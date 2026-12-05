const { ObjectId } = require("mongodb");

const UNLIMITED_LIMIT = -1;

const DEFAULT_PLAN_LIMITS = {
  students: 150,
  teachers: 15,
  staff: 10,
};

const DEFAULT_PLAN_PRICES = {
  monthly: 950,
  yearly: 9462,
};

const PLAN_ALIAS_GROUPS = [
  ["basic", "বেসিক"],
  ["standard", "স্ট্যান্ডার্ড"],
  ["premium", "প্রিমিয়াম", "প্রিমিয়াম"],
];

const toObjectId = (id) => {
  if (!id) return null;
  if (id instanceof ObjectId) return id;
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
};

const getMadrasaIdFilter = (madrasaId) => {
  const oid = toObjectId(madrasaId);
  if (!oid) return madrasaId || null;
  return { $in: [oid, oid.toString()] };
};

const isUnlimited = (limit) => Number(limit) === UNLIMITED_LIMIT;

const normalizeLimit = (value, fallback = 0) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num < 0) return UNLIMITED_LIMIT;
  return Math.floor(num);
};

const normalizeNonNegativeInt = (value, fallback = 0) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
};

const computeEffectiveLimit = (baseLimit, addonCount = 0) => {
  const base = normalizeLimit(baseLimit, 0);
  if (base === UNLIMITED_LIMIT) return UNLIMITED_LIMIT;
  return base + normalizeNonNegativeInt(addonCount, 0);
};

const isTeacherRole = (role) => {
  return String(role || "").trim().toLowerCase() === "teacher";
};

const normalizePlanSlug = (name = "", explicitSlug = "") => {
  const raw = String(explicitSlug || name || "").trim().toLowerCase();
  if (!raw) return "basic";
  for (const group of PLAN_ALIAS_GROUPS) {
    if (group.includes(raw)) return group[0];
  }
  return raw;
};

const getAliasCandidates = (planValue) => {
  const norm = String(planValue || "").trim().toLowerCase();
  if (!norm) return [];
  const candidates = new Set([norm]);
  for (const group of PLAN_ALIAS_GROUPS) {
    if (group.includes(norm)) {
      group.forEach((alias) => candidates.add(alias));
    }
  }
  return Array.from(candidates);
};

/**
 * Normalize a plan document so callers always receive numeric student/teacher/staff limits.
 */
const normalizePlanDocument = (planDoc) => {
  if (!planDoc) return null;
  const slug = normalizePlanSlug(planDoc.name, planDoc.slug);
  const fallbackTeachers =
    slug === "basic" ? 5 : slug === "standard" ? 12 : slug === "premium" ? 30 : DEFAULT_PLAN_LIMITS.teachers;
  const fallbackStaff =
    slug === "basic" ? 3 : slug === "standard" ? 6 : slug === "premium" ? 15 : DEFAULT_PLAN_LIMITS.staff;

  return {
    ...planDoc,
    slug,
    studentLimit: normalizeLimit(planDoc.studentLimit, DEFAULT_PLAN_LIMITS.students),
    teacherLimit: normalizeLimit(planDoc.teacherLimit, fallbackTeachers),
    staffLimit: normalizeLimit(planDoc.staffLimit, fallbackStaff),
  };
};

/**
 * Look up a dynamic plan document from the `plans` collection by planId or plan name/slug.
 */
const findPlan = async (db, { planId = null, plan = null } = {}) => {
  const planOid = toObjectId(planId);
  if (planOid) {
    const byId = await db.collection("plans").findOne({ _id: planOid });
    if (byId) return normalizePlanDocument(byId);
  }

  const planStr = String(plan || "").trim();
  if (!planStr) return null;

  const allPlans = await db.collection("plans").find().sort({ order: 1, created_at: 1 }).toArray();
  const candidates = getAliasCandidates(planStr);

  const matched =
    allPlans.find((p) => String(p._id) === planStr) ||
    allPlans.find((p) => candidates.includes(String(p.slug || "").trim().toLowerCase())) ||
    allPlans.find((p) => candidates.includes(String(p.name || "").trim().toLowerCase()));

  return matched ? normalizePlanDocument(matched) : null;
};

const resolvePlanLimits = (planDoc, fallbackLimits = DEFAULT_PLAN_LIMITS) => {
  if (!planDoc) {
    return {
      students: normalizeLimit(fallbackLimits.students, DEFAULT_PLAN_LIMITS.students),
      teachers: normalizeLimit(fallbackLimits.teachers, DEFAULT_PLAN_LIMITS.teachers),
      staff: normalizeLimit(fallbackLimits.staff, DEFAULT_PLAN_LIMITS.staff),
    };
  }

  const normalized = normalizePlanDocument(planDoc);
  return {
    students: normalized.studentLimit,
    teachers: normalized.teacherLimit,
    staff: normalized.staffLimit,
  };
};

const extractAddonsInput = (input = {}, existingSub = {}) => {
  const existingAddons = existingSub.addons || {};
  const inputAddons = input.addons && typeof input.addons === "object" ? input.addons : {};

  return {
    students: normalizeNonNegativeInt(
      inputAddons.students ?? input.extraStudents ?? existingAddons.students,
      0
    ),
    teachers: normalizeNonNegativeInt(
      inputAddons.teachers ?? input.extraTeachers ?? existingAddons.teachers,
      0
    ),
    staff: normalizeNonNegativeInt(
      inputAddons.staff ?? input.extraStaff ?? existingAddons.staff,
      0
    ),
  };
};

/**
 * Build a complete, backward-compatible `subscription` object for a Madrasa tenant.
 */
const buildMadrasaSubscription = ({ planDoc = null, existingSub = {}, input = {} }) => {
  const cycle = String(
    input.billingCycle || existingSub.billingCycle || "monthly"
  ).toLowerCase() === "yearly"
    ? "yearly"
    : "monthly";

  const hasPlanChanged = Boolean(
    planDoc &&
      ((input.planId && String(input.planId) !== String(existingSub.planId || "")) ||
        (input.plan &&
          String(input.plan).trim().toLowerCase() !==
            String(existingSub.plan || "").trim().toLowerCase()))
  );

  const existingBase = existingSub.baseLimits || {
    students:
      existingSub.studentLimit !== undefined
        ? normalizeLimit(existingSub.studentLimit, DEFAULT_PLAN_LIMITS.students)
        : DEFAULT_PLAN_LIMITS.students,
    teachers:
      existingSub.teacherLimit !== undefined
        ? normalizeLimit(existingSub.teacherLimit, DEFAULT_PLAN_LIMITS.teachers)
        : DEFAULT_PLAN_LIMITS.teachers,
    staff:
      existingSub.staffLimit !== undefined
        ? normalizeLimit(existingSub.staffLimit, DEFAULT_PLAN_LIMITS.staff)
        : DEFAULT_PLAN_LIMITS.staff,
  };

  const baseLimits = planDoc
    ? resolvePlanLimits(planDoc, existingBase)
    : {
        students: normalizeLimit(
          input.baseStudentLimit ?? existingBase.students,
          DEFAULT_PLAN_LIMITS.students
        ),
        teachers: normalizeLimit(
          input.baseTeacherLimit ?? existingBase.teachers,
          DEFAULT_PLAN_LIMITS.teachers
        ),
        staff: normalizeLimit(
          input.baseStaffLimit ?? existingBase.staff,
          DEFAULT_PLAN_LIMITS.staff
        ),
      };

  const addons = extractAddonsInput(input, existingSub);

  const effectiveLimits = {
    students: computeEffectiveLimit(baseLimits.students, addons.students),
    teachers: computeEffectiveLimit(baseLimits.teachers, addons.teachers),
    staff: computeEffectiveLimit(baseLimits.staff, addons.staff),
  };

  // Legacy direct override support if caller sends explicit studentLimit without addons
  if (
    input.addons === undefined &&
    input.extraStudents === undefined &&
    input.studentLimit !== undefined &&
    input.studentLimit !== null &&
    !hasPlanChanged
  ) {
    const requestedStudentLimit = normalizeLimit(input.studentLimit, effectiveLimits.students);
    if (requestedStudentLimit !== effectiveLimits.students) {
      if (baseLimits.students !== UNLIMITED_LIMIT && requestedStudentLimit >= baseLimits.students) {
        addons.students = requestedStudentLimit - baseLimits.students;
      } else {
        baseLimits.students = requestedStudentLimit;
        addons.students = 0;
      }
      effectiveLimits.students = requestedStudentLimit;
    }
  }

  let basePrice =
    existingSub.basePrice !== undefined
      ? Number(existingSub.basePrice)
      : existingSub.price !== undefined
        ? Number(existingSub.price)
        : DEFAULT_PLAN_PRICES[cycle];

  if (planDoc) {
    basePrice =
      cycle === "yearly"
        ? Number(planDoc.priceYearly ?? DEFAULT_PLAN_PRICES.yearly)
        : Number(planDoc.priceMonthly ?? DEFAULT_PLAN_PRICES.monthly);
  }

  const addonPrice =
    input.addonPrice !== undefined && input.addonPrice !== null && input.addonPrice !== ""
      ? Math.max(0, Number(input.addonPrice) || 0)
      : Math.max(0, Number(existingSub.addonPrice || 0));

  const explicitPrice =
    input.price !== undefined && input.price !== null && input.price !== ""
      ? Math.max(0, Number(input.price) || 0)
      : null;

  const totalPrice = explicitPrice !== null ? explicitPrice : basePrice + addonPrice;

  const planName =
    planDoc?.name ||
    String(input.plan || existingSub.plan || "Basic").trim() ||
    "Basic";
  const planSlug = planDoc?.slug || normalizePlanSlug(planName);

  let nextBillingDate = existingSub.nextBillingDate ? new Date(existingSub.nextBillingDate) : null;
  if (input.nextBillingDate) {
    nextBillingDate = new Date(input.nextBillingDate);
  } else if (!nextBillingDate || Number.isNaN(nextBillingDate.getTime())) {
    const days = cycle === "yearly" ? 365 : 30;
    nextBillingDate = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  const status = String(
    input.status || existingSub.status || "active"
  ).toLowerCase();

  return {
    planLabel: planName,
    subscription: {
      planId: planDoc?._id || existingSub.planId || null,
      plan: planName,
      planSlug,
      billingCycle: cycle,
      basePrice,
      addonPrice,
      price: totalPrice,
      baseLimits,
      addons,
      studentLimit: effectiveLimits.students,
      teacherLimit: effectiveLimits.teachers,
      staffLimit: effectiveLimits.staff,
      status,
      startDate: existingSub.startDate || new Date(),
      nextBillingDate,
    },
  };
};

/**
 * Resolve effective limits & normalized subscription for any Madrasa document (including legacy docs).
 */
const resolveMadrasaEntitlements = async (db, madrasa) => {
  const sub = madrasa?.subscription || {};
  let planDoc = null;

  if (
    sub.planId ||
    sub.teacherLimit === undefined ||
    sub.staffLimit === undefined ||
    !sub.baseLimits
  ) {
    planDoc = await findPlan(db, {
      planId: sub.planId || null,
      plan: sub.plan || madrasa?.plan || null,
    });
  }

  const planLimits = resolvePlanLimits(planDoc, DEFAULT_PLAN_LIMITS);
  const addons = {
    students: normalizeNonNegativeInt(sub.addons?.students, 0),
    teachers: normalizeNonNegativeInt(sub.addons?.teachers, 0),
    staff: normalizeNonNegativeInt(sub.addons?.staff, 0),
  };

  const baseLimits = {
    students: normalizeLimit(
      sub.baseLimits?.students ?? sub.studentLimit ?? planLimits.students,
      planLimits.students
    ),
    teachers: normalizeLimit(
      sub.baseLimits?.teachers ?? sub.teacherLimit ?? planLimits.teachers,
      planLimits.teachers
    ),
    staff: normalizeLimit(
      sub.baseLimits?.staff ?? sub.staffLimit ?? planLimits.staff,
      planLimits.staff
    ),
  };

  const studentLimit =
    sub.studentLimit !== undefined && !sub.baseLimits
      ? normalizeLimit(sub.studentLimit, baseLimits.students)
      : computeEffectiveLimit(baseLimits.students, addons.students);

  const teacherLimit =
    sub.teacherLimit !== undefined && !sub.baseLimits
      ? normalizeLimit(sub.teacherLimit, baseLimits.teachers)
      : computeEffectiveLimit(baseLimits.teachers, addons.teachers);

  const staffLimit =
    sub.staffLimit !== undefined && !sub.baseLimits
      ? normalizeLimit(sub.staffLimit, baseLimits.staff)
      : computeEffectiveLimit(baseLimits.staff, addons.staff);

  return {
    planId: sub.planId || planDoc?._id || null,
    planName: planDoc?.name || sub.plan || madrasa?.plan || "Basic",
    planSlug: sub.planSlug || planDoc?.slug || normalizePlanSlug(sub.plan || madrasa?.plan),
    billingCycle: String(sub.billingCycle || "monthly").toLowerCase(),
    basePrice: Number(sub.basePrice ?? sub.price ?? 999),
    addonPrice: Number(sub.addonPrice || 0),
    price: Number(sub.price ?? 999),
    baseLimits,
    addons,
    limits: {
      students: studentLimit,
      teachers: teacherLimit,
      staff: staffLimit,
    },
    nextBillingDate: sub.nextBillingDate || null,
    status: sub.status || "active",
    startDate: sub.startDate || null,
  };
};

/**
 * Count active students, teachers, and non-teacher staff for a single Madrasa.
 */
const getMadrasaUsageCounts = async (db, madrasaId) => {
  const filter = getMadrasaIdFilter(madrasaId);
  if (!filter) return { students: 0, teachers: 0, staff: 0 };

  const activeStaffBase = {
    madrasa_id: filter,
    status: { $nin: ["Inactive", "inactive"] },
  };

  const [students, teachers, staff] = await Promise.all([
    db.collection("students").countDocuments({
      madrasa_id: filter,
      admissionStatus: { $ne: "Inactive" },
    }),
    db.collection("staff").countDocuments({
      ...activeStaffBase,
      role: /^teacher$/i,
    }),
    db.collection("staff").countDocuments({
      ...activeStaffBase,
      role: { $not: /^teacher$/i },
    }),
  ]);

  return { students, teachers, staff };
};

/**
 * Verify whether a Madrasa can admit/create `addingCount` more students.
 */
const checkStudentCapacity = async (db, madrasaId, addingCount = 1) => {
  const madrasaOid = toObjectId(madrasaId);
  if (!madrasaOid) return { allowed: true };

  const madrasa = await db.collection("madrasas").findOne({ _id: madrasaOid });
  if (!madrasa) {
    return { allowed: false, notFound: true, message: "Madrasa not found." };
  }

  const entitlements = await resolveMadrasaEntitlements(db, madrasa);
  const planLimit = entitlements.limits.students;

  if (isUnlimited(planLimit)) {
    return {
      allowed: true,
      limit: UNLIMITED_LIMIT,
      current: 0,
      adding: addingCount,
      entitlements,
    };
  }

  const currentStudentsCount = await db.collection("students").countDocuments({
    madrasa_id: getMadrasaIdFilter(madrasaOid),
    admissionStatus: { $ne: "Inactive" },
  });

  if (currentStudentsCount + addingCount > planLimit) {
    const attemptSegment =
      addingCount > 1 ? `, and you tried to add ${addingCount}` : "";
    return {
      allowed: false,
      limit: planLimit,
      current: currentStudentsCount,
      adding: addingCount,
      baseLimit: entitlements.baseLimits.students,
      addonLimit: entitlements.addons.students,
      message: `Subscription capacity limit exceeded! Your current plan allows up to ${planLimit} students. You currently have ${currentStudentsCount} registered${attemptSegment}. Please contact Super Admin to upgrade your subscription or add extra student slots.`,
    };
  }

  return {
    allowed: true,
    limit: planLimit,
    current: currentStudentsCount,
    adding: addingCount,
    entitlements,
  };
};

/**
 * Verify whether a Madrasa can add/activate an employee under the Teacher or Staff quota.
 */
const checkStaffCapacity = async (db, madrasaId, role, { excludeStaffId = null } = {}) => {
  const madrasaOid = toObjectId(madrasaId);
  if (!madrasaOid) return { allowed: true };

  const madrasa = await db.collection("madrasas").findOne({ _id: madrasaOid });
  if (!madrasa) {
    return { allowed: false, notFound: true, message: "Madrasa not found." };
  }

  const entitlements = await resolveMadrasaEntitlements(db, madrasa);
  const teacher = isTeacherRole(role);
  const category = teacher ? "teacher" : "staff";
  const categoryLabel = teacher ? "teachers" : "staff members";
  const limit = teacher ? entitlements.limits.teachers : entitlements.limits.staff;

  if (isUnlimited(limit)) {
    return {
      allowed: true,
      category,
      limit: UNLIMITED_LIMIT,
      current: 0,
      entitlements,
    };
  }

  const query = {
    madrasa_id: getMadrasaIdFilter(madrasaOid),
    status: { $nin: ["Inactive", "inactive"] },
    role: teacher ? /^teacher$/i : { $not: /^teacher$/i },
  };

  const excludeOid = toObjectId(excludeStaffId);
  if (excludeOid) {
    query._id = { $ne: excludeOid };
  }

  const currentCount = await db.collection("staff").countDocuments(query);

  if (currentCount + 1 > limit) {
    return {
      allowed: false,
      category,
      limit,
      current: currentCount,
      adding: 1,
      baseLimit: teacher ? entitlements.baseLimits.teachers : entitlements.baseLimits.staff,
      addonLimit: teacher ? entitlements.addons.teachers : entitlements.addons.staff,
      message: `Subscription capacity limit exceeded! Your current plan allows up to ${limit} ${categoryLabel}. You currently have ${currentCount} active. Please contact Super Admin to upgrade your subscription or add extra ${categoryLabel}.`,
    };
  }

  return {
    allowed: true,
    category,
    limit,
    current: currentCount,
    entitlements,
  };
};

module.exports = {
  UNLIMITED_LIMIT,
  DEFAULT_PLAN_LIMITS,
  isUnlimited,
  isTeacherRole,
  normalizeLimit,
  normalizeNonNegativeInt,
  computeEffectiveLimit,
  normalizePlanSlug,
  normalizePlanDocument,
  getMadrasaIdFilter,
  findPlan,
  resolvePlanLimits,
  buildMadrasaSubscription,
  resolveMadrasaEntitlements,
  getMadrasaUsageCounts,
  checkStudentCapacity,
  checkStaffCapacity,
};
