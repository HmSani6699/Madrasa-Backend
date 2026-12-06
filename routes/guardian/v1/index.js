const router = require("express").Router();
const root = process.cwd();
const Joi = require("joi");
const { ObjectId } = require("mongodb");

const validate = require(`${root}/middleware/validate`);
const authMiddleware = require(`${root}/middleware/authenticate`);
const tenantMiddleware = require(`${root}/middleware/tenantMiddleware`);
const rbacMiddleware = require(`${root}/middleware/rbacMiddleware`);
const mongoConnect = require(`${root}/services/mongo-connect`);
const authService = require(`${root}/services/auth.service`);
const { getPanelNoticeFeed } = require(`${root}/routes/events/v1/helpers`);

router.use(authMiddleware);
router.use(tenantMiddleware);
router.use(rbacMiddleware(["guardian"]));

/* =========================
   HELPERS
========================= */

const toObjectId = (id) => {
  if (!id) return null;
  if (id instanceof ObjectId) return id;
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
};

const getMadrasaFilter = (madrasaId) => {
  if (!madrasaId) return null;
  const oid = toObjectId(madrasaId);
  return oid ? { $in: [oid, oid.toString()] } : madrasaId;
};

const idFilter = (id) => {
  if (!id) return null;
  const oid = toObjectId(id);
  return oid ? { $in: [oid, oid.toString()] } : String(id);
};

const studentMatchValues = (student) =>
  [student?._id, student?._id?.toString(), student?.student_id].filter(Boolean);

const resolveGuardianAndChildren = async (db, reqUser) => {
  const madrasaFilter = getMadrasaFilter(reqUser.madrasa_id);
  const dbUser = await db.collection("users").findOne({ _id: toObjectId(reqUser.userId) });
  if (!dbUser) return { dbUser: null, parent: null, children: [] };

  let parent = null;
  if (dbUser.reference_id && ObjectId.isValid(dbUser.reference_id)) {
    parent = await db.collection("parents").findOne({ _id: new ObjectId(dbUser.reference_id) });
  }
  if (!parent) {
    parent = await db.collection("parents").findOne({ userId: dbUser._id });
  }
  if (!parent && reqUser.username) {
    parent = await db.collection("parents").findOne({
      contact: reqUser.username,
      madrasa_id: madrasaFilter,
    });
  }

  if (!parent) return { dbUser, parent: null, children: [] };

  const rawChildren = await db
    .collection("students")
    .find({
      guardian_id: { $in: [parent._id, parent._id.toString()] },
      madrasa_id: madrasaFilter,
    })
    .sort({ created_at: 1 })
    .toArray();

  const classIds = [...new Set(rawChildren.map((s) => toObjectId(s.class_id)).filter(Boolean))];
  const sectionIds = [...new Set(rawChildren.map((s) => toObjectId(s.section_id)).filter(Boolean))];

  const [classes, sections] = await Promise.all([
    classIds.length ? db.collection("classes").find({ _id: { $in: classIds } }).toArray() : [],
    sectionIds.length ? db.collection("sections").find({ _id: { $in: sectionIds } }).toArray() : [],
  ]);

  const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c]));
  const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s]));

  const children = rawChildren.map((st) => {
    const cls = classMap[String(st.class_id)] || null;
    const sec = sectionMap[String(st.section_id)] || null;
    const fullName =
      [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student";
    const initials = fullName
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();

    return {
      ...st,
      id: st._id.toString(),
      name: fullName,
      initials: initials || "ST",
      class: cls?.name || "",
      section: sec?.name || "",
      roll: st.roll_number || "",
      pendingDue: Number(st.pendingDue) || 0,
    };
  });

  return { dbUser, parent, children };
};

const pickTargetChild = (children, requestedStudentId) => {
  if (!children.length) return { child: null, denied: false };
  if (!requestedStudentId) return { child: children[0], denied: false };
  const found = children.find(
    (c) =>
      c.id === String(requestedStudentId) ||
      (c.student_id && c.student_id === String(requestedStudentId))
  );
  if (!found) return { child: null, denied: true };
  return { child: found, denied: false };
};

/* =========================
   VALIDATION SCHEMAS
========================= */

const updateProfileSchema = Joi.object({
  fatherName: Joi.string().trim().min(1).max(120).optional(),
  motherName: Joi.string().trim().allow("", null).max(120).optional(),
  fatherOccupation: Joi.string().trim().allow("", null).max(120).optional(),
  motherOccupation: Joi.string().trim().allow("", null).max(120).optional(),
  motherContact: Joi.string().trim().allow("", null).max(30).optional(),
  emergencyContact: Joi.string().trim().allow("", null).max(30).optional(),
  email: Joi.string().trim().email({ tlds: false }).allow("", null).optional(),
  address: Joi.string().trim().allow("", null).max(500).optional(),
  fatherPhoto: Joi.string().allow("", null).optional(),
  motherPhoto: Joi.string().allow("", null).optional(),
  guardianNID: Joi.string().allow("", null).optional(),
  signature: Joi.string().allow("", null).optional(),
});

const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().required(),
  newPassword: Joi.string().min(6).max(100).required(),
});

const leaveApplicationSchema = Joi.object({
  student_id: Joi.string().required(),
  fromDate: Joi.string().required(),
  toDate: Joi.string().required(),
  leaveType: Joi.string().valid("Sick", "Family", "Emergency", "Other").default("Family"),
  reason: Joi.string().trim().min(3).max(1000).required(),
});

const sendMessageSchema = Joi.object({
  student_id: Joi.string().allow("", null).optional(),
  teacher_id: Joi.string().allow("", null).optional(),
  recipient_name: Joi.string().allow("", null).optional(),
  subject: Joi.string().trim().allow("").max(200).optional(),
  category: Joi.string()
    .valid("Academic", "Finance", "Attendance", "Hifz", "General")
    .default("General"),
  message: Joi.string().trim().min(1).max(2000).required(),
});

/* =========================
   1. PROFILE & PASSWORD
========================= */

const getGuardianProfile = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { dbUser, parent, children } = await resolveGuardianAndChildren(db, req.user);

    if (!parent) {
      return res.status(404).json({ success: false, message: "Guardian profile not found" });
    }

    const childIds = children.map((c) => c.id);
    const allStudentIds = children.flatMap((c) => studentMatchValues(c));

    // Fetch per-child summaries (attendance, fees, boarding, transport, hifz)
    const [
      attendanceDocs,
      pendingFeeDocs,
      paidTransactions,
      boardingDocs,
      transportDocs,
      portalSettings,
    ] = await Promise.all([
      allStudentIds.length
        ? db
            .collection("attendance")
            .find({
              madrasa_id: madrasaFilter,
              type: "student",
              student_id: { $in: allStudentIds },
            })
            .toArray()
        : [],
      childIds.length
        ? db
            .collection("student_fees")
            .find({
              madrasa_id: madrasaFilter,
              student_id: { $in: childIds },
              status: { $in: ["Unpaid", "Partial"] },
            })
            .toArray()
        : [],
      allStudentIds.length
        ? db
            .collection("transactions")
            .find({
              madrasa_id: madrasaFilter,
              category: "Fee",
              status: { $ne: "Voided" },
              is_voided: { $ne: true },
              $or: [
                { reference_id: { $in: allStudentIds } },
                { student_id: { $in: allStudentIds } },
              ],
            })
            .toArray()
        : [],
      childIds.length
        ? db
            .collection("boarding_students")
            .find({ madrasa_id: madrasaFilter, student_id: { $in: childIds }, status: "Active" })
            .toArray()
        : [],
      childIds.length
        ? db
            .collection("transport_students")
            .find({ madrasa_id: madrasaFilter, student_id: { $in: childIds }, status: "Active" })
            .toArray()
        : [],
      db.collection("portal_settings").findOne({ madrasa_id: madrasaFilter }),
    ]);

    const boardingMap = new Map(boardingDocs.map((b) => [String(b.student_id), b]));
    const transportMap = new Map(transportDocs.map((t) => [String(t.student_id), t]));

    let totalPaid = 0;
    paidTransactions.forEach((tx) => {
      totalPaid += Number(tx.amount) || 0;
    });

    const enrichedChildren = children.map((child) => {
      const ids = new Set(studentMatchValues(child).map(String));
      const childAtt = attendanceDocs.filter((a) => ids.has(String(a.student_id)));
      const presentCount = childAtt.filter(
        (a) => a.status === "Present" || a.status === "Late"
      ).length;
      const attendanceRate = childAtt.length
        ? Math.round((presentCount / childAtt.length) * 100)
        : null;

      const childPendingInvoices = pendingFeeDocs.filter((f) => String(f.student_id) === child.id);
      const invoiceDue = childPendingInvoices.reduce(
        (sum, f) => sum + Math.max(0, (Number(f.amount) || 0) - (Number(f.paid_amount) || 0)),
        0
      );
      const effectiveDue = Math.max(Number(child.pendingDue) || 0, invoiceDue);

      const boardingInfo = boardingMap.get(child.id);
      const transportInfo = transportMap.get(child.id);

      return {
        id: child.id,
        name: child.name,
        firstName: child.firstName || "",
        lastName: child.lastName || "",
        initials: child.initials,
        student_id: child.student_id || "",
        roll: child.roll || "",
        class: child.class || "",
        class_id: child.class_id || "",
        section: child.section || "",
        section_id: child.section_id || "",
        gender: child.gender || "",
        bloodGroup: child.bloodGroup || "",
        dateOfBirth: child.dateOfBirth || null,
        academicYear: child.academicYear || "",
        admissionDate: child.admissionDate || null,
        admissionStatus: child.admissionStatus || "Active",
        photo: child.photo || "",
        pendingDue: effectiveDue,
        attendanceRate,
        attendanceTotal: childAtt.length,
        boarding: boardingInfo
          ? {
              enrolled: true,
              residential_type: boardingInfo.residential_type || "Residential",
              monthly_fee: Number(boardingInfo.monthly_fee) || 0,
            }
          : child.boarding?.enrolled
          ? child.boarding
          : null,
        transport: transportInfo
          ? {
              enrolled: true,
              route_name: transportInfo.route_name || "",
              stoppage: transportInfo.stoppage || "",
              monthly_fee: Number(transportInfo.monthly_fee) || 0,
            }
          : child.transport?.required
          ? child.transport
          : null,
      };
    });

    const combinedDue = enrichedChildren.reduce((sum, c) => sum + (Number(c.pendingDue) || 0), 0);

    const madrasa = req.madrasa;
    const madrasaProfile = {
      name: portalSettings?.branding?.name || madrasa?.name || "",
      englishName: portalSettings?.branding?.englishName || madrasa?.englishName || "",
      address: portalSettings?.contact?.address || madrasa?.address || "",
      phone: portalSettings?.contact?.phone || madrasa?.phone || "",
      email: portalSettings?.contact?.email || madrasa?.contact_email || madrasa?.email || "",
      logo: portalSettings?.branding?.logo || madrasa?.logo || "",
      slug: madrasa?.slug || "",
      madrasa_code: madrasa?.madrasa_code || "",
      officeHours: portalSettings?.contact?.officeHours || "",
    };

    res.status(200).json({
      success: true,
      data: {
        profile: {
          _id: parent._id,
          id: parent._id.toString(),
          fatherName: parent.fatherName || "",
          motherName: parent.motherName || "",
          fatherOccupation: parent.fatherOccupation || "",
          motherOccupation: parent.motherOccupation || "",
          contact: parent.contact || "",
          motherContact: parent.motherContact || "",
          emergencyContact: parent.emergencyContact || "",
          email: parent.email || "",
          address: parent.address || "",
          fatherPhoto: parent.fatherPhoto || "",
          motherPhoto: parent.motherPhoto || "",
          guardianNID: parent.guardianNID || "",
          signature: parent.signature || dbUser?.signature || "",
          status: parent.status || "active",
          created_at: parent.created_at || null,
          updated_at: parent.updated_at || null,
        },
        summary: {
          childrenCount: enrichedChildren.length,
          combinedDue,
          totalPaid,
        },
        children: enrichedChildren,
        madrasa: madrasaProfile,
      },
    });
  } catch (error) {
    console.error("Guardian getProfile error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateGuardianProfile = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { dbUser, parent } = await resolveGuardianAndChildren(db, req.user);

    if (!parent) {
      return res.status(404).json({ success: false, message: "Guardian profile not found" });
    }

    const updates = { ...req.body, updated_at: Date.now() };
    await db.collection("parents").updateOne({ _id: parent._id }, { $set: updates });

    if (dbUser && (req.body.email !== undefined || req.body.signature !== undefined)) {
      const userUpdates = { updated_at: Date.now() };
      if (req.body.email !== undefined) userUpdates.email = req.body.email;
      if (req.body.signature !== undefined) userUpdates.signature = req.body.signature || "";
      await db
        .collection("users")
        .updateOne({ _id: dbUser._id }, { $set: userUpdates });
    }

    const updatedParent = await db.collection("parents").findOne({ _id: parent._id });

    res.status(200).json({
      success: true,
      message: "অভিভাবকের প্রোফাইল সফলভাবে হালনাগাদ হয়েছে",
      data: {
        profile: updatedParent,
      },
    });
  } catch (error) {
    console.error("Guardian updateProfile error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const changeGuardianPassword = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { currentPassword, newPassword } = req.body;
    const dbUser = await db.collection("users").findOne({ _id: toObjectId(req.user.userId) });

    if (!dbUser) {
      return res.status(404).json({ success: false, message: "User account not found" });
    }

    const isMatch = await authService.comparePassword(currentPassword, dbUser.password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "বর্তমান পাসওয়ার্ডটি সঠিক নয়" });
    }

    const hashedPassword = await authService.hashPassword(newPassword);
    await db
      .collection("users")
      .updateOne({ _id: dbUser._id }, { $set: { password: hashedPassword, updated_at: Date.now() } });

    res.status(200).json({
      success: true,
      message: "পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে",
    });
  } catch (error) {
    console.error("Guardian changePassword error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   2. DASHBOARD OVERVIEW
========================= */

const getGuardianOverview = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { dbUser, parent, children } = await resolveGuardianAndChildren(db, req.user);

    if (!parent) {
      return res.status(404).json({ success: false, message: "Guardian profile not found" });
    }

    if (!children.length) {
      return res.status(200).json({
        success: true,
        data: {
          children: [],
          activeChild: null,
          notices: [],
        },
      });
    }

    const { child, denied } = pickTargetChild(children, req.query.student_id);
    if (denied) {
      return res.status(403).json({ success: false, message: "Access denied for this student" });
    }

    const matchIds = studentMatchValues(child);
    const allMatchIds = children.flatMap((c) => studentMatchValues(c));

    // Month range
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const todayDayName = dayNames[now.getDay()];

    const [
      monthAttendance,
      todayAttendanceDoc,
      pendingFees,
      transactions,
      routines,
      hifzLatest,
      resultsRaw,
      upcomingExams,
      smsLogs,
      allChildrenPendingFees,
      allChildrenTodayAtt,
    ] = await Promise.all([
      db
        .collection("attendance")
        .find({
          madrasa_id: madrasaFilter,
          type: "student",
          student_id: { $in: matchIds },
          date: { $gte: monthStart, $lte: monthEnd },
        })
        .toArray(),
      db.collection("attendance").findOne({
        madrasa_id: madrasaFilter,
        type: "student",
        student_id: { $in: matchIds },
        date: { $gte: todayStart, $lte: todayEnd },
      }),
      db
        .collection("student_fees")
        .find({
          madrasa_id: madrasaFilter,
          student_id: child.id,
          status: { $in: ["Unpaid", "Partial"] },
        })
        .toArray(),
      db
        .collection("transactions")
        .find({
          madrasa_id: madrasaFilter,
          category: "Fee",
          status: { $ne: "Voided" },
          is_voided: { $ne: true },
          $or: [{ reference_id: { $in: matchIds } }, { student_id: { $in: matchIds } }],
        })
        .sort({ date: -1, created_at: -1 })
        .limit(5)
        .toArray(),
      child.class_id
        ? db
            .collection("class_routines")
            .find({
              madrasa_id: madrasaFilter,
              class_id: idFilter(child.class_id),
              ...(child.section_id ? { section_id: idFilter(child.section_id) } : {}),
              day: todayDayName,
            })
            .toArray()
        : [],
      db
        .collection("hifz_daily_entries")
        .find({ madrasa_id: madrasaFilter, student_id: child.id })
        .sort({ date: -1 })
        .limit(1)
        .toArray(),
      db
        .collection("results")
        .find({ madrasa_id: madrasaFilter, student_id: { $in: matchIds } })
        .sort({ created_at: -1 })
        .limit(20)
        .toArray(),
      db
        .collection("exams")
        .find({
          madrasa_id: madrasaFilter,
          status: { $in: ["Scheduled", "Ongoing"] },
        })
        .sort({ start_date: 1 })
        .limit(5)
        .toArray(),
      db
        .collection("sms_logs")
        .find({
          madrasa_id: madrasaFilter,
          $or: [
            { phone: parent.contact },
            { recipient_phone: parent.contact },
            { target_group: { $in: ["all_guardians", "guardians", "all"] } },
          ],
        })
        .sort({ created_at: -1 })
        .limit(5)
        .toArray(),
      db
        .collection("student_fees")
        .find({
          madrasa_id: madrasaFilter,
          student_id: { $in: children.map((c) => c.id) },
          status: { $in: ["Unpaid", "Partial"] },
        })
        .toArray(),
      db
        .collection("attendance")
        .find({
          madrasa_id: madrasaFilter,
          type: "student",
          student_id: { $in: allMatchIds },
          date: { $gte: todayStart, $lte: todayEnd },
        })
        .toArray(),
    ]);

    // Attendance stats
    const present = monthAttendance.filter((a) => a.status === "Present").length;
    const late = monthAttendance.filter((a) => a.status === "Late").length;
    const absent = monthAttendance.filter((a) => a.status === "Absent").length;
    const leave = monthAttendance.filter((a) => a.status === "Leave" || a.status === "Excused").length;
    const attRate = monthAttendance.length
      ? Math.round(((present + late) / monthAttendance.length) * 100)
      : null;

    // Fee stats
    const invoiceDue = pendingFees.reduce(
      (sum, f) => sum + Math.max(0, (Number(f.amount) || 0) - (Number(f.paid_amount) || 0)),
      0
    );
    const totalDue = Math.max(Number(child.pendingDue) || 0, invoiceDue);
    const totalPaid = transactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

    // Populate today's routine
    const todayPeriodsRaw = routines.flatMap((r) => r.periods || []);
    const subIds = [...new Set(todayPeriodsRaw.map((p) => toObjectId(p.subject_id)).filter(Boolean))];
    const teacherIds = [...new Set(todayPeriodsRaw.map((p) => toObjectId(p.teacher_id)).filter(Boolean))];
    const [subDocs, staffDocs] = await Promise.all([
      subIds.length ? db.collection("subjects").find({ _id: { $in: subIds } }).toArray() : [],
      teacherIds.length ? db.collection("staff").find({ _id: { $in: teacherIds } }).toArray() : [],
    ]);
    const subMap = Object.fromEntries(subDocs.map((s) => [s._id.toString(), s.name]));
    const staffMap = Object.fromEntries(staffDocs.map((s) => [s._id.toString(), s.name]));

    const todayRoutine = todayPeriodsRaw.map((p) => ({
      startTime: p.startTime,
      endTime: p.endTime,
      subject: subMap[String(p.subject_id)] || "Subject",
      teacher: staffMap[String(p.teacher_id)] || "Teacher",
      roomNumber: p.roomNumber || "",
    }));

    // Exam average
    const avgScore = resultsRaw.length
      ? Math.round(
          resultsRaw.reduce(
            (sum, r) =>
              sum +
              (Number(r.total_marks) > 0
                ? ((Number(r.marks_obtained) || 0) / Number(r.total_marks)) * 100
                : 0),
            0
          ) / resultsRaw.length
        )
      : null;

    // Exam names for upcoming exams
    const examNameIds = [...new Set(upcomingExams.map((e) => toObjectId(e.exam_name_id)).filter(Boolean))];
    const examNameDocs = examNameIds.length
      ? await db.collection("exam_names").find({ _id: { $in: examNameIds } }).toArray()
      : [];
    const examNameMap = Object.fromEntries(examNameDocs.map((en) => [en._id.toString(), en.name]));

    const adminEventsNotices = await getPanelNoticeFeed(db, {
      madrasaId: req.user.madrasa_id,
      role: "guardian",
      limit: 5,
    });

    const notices = [
      ...adminEventsNotices.map((item) => ({
        id: item.id,
        title: item.title,
        date: item.date || item.created_at,
        time: item.time,
        location: item.location,
        type: item.type,
        kind: item.kind,
        priority: item.priority,
        status: item.status,
        summary: item.summary,
      })),
      ...upcomingExams.map((ex) => ({
        id: ex._id.toString(),
        title: examNameMap[String(ex.exam_name_id)] || "আসন্ন পরীক্ষা",
        date: ex.start_date,
        type: "Exam",
        summary: `শুরু: ${new Date(ex.start_date).toLocaleDateString("bn-BD")} (${ex.status})`,
      })),
      ...smsLogs.map((log) => ({
        id: log._id.toString(),
        title: log.title || "মাদ্রাসা বার্তা",
        date: log.created_at || new Date(),
        type: "Notice",
        summary: log.message || log.content || "",
      })),
    ].slice(0, 6);

    const allChildrenSummary = children.map((c) => {
      const cIds = new Set(studentMatchValues(c).map(String));
      const todayRec = allChildrenTodayAtt.find((a) => cIds.has(String(a.student_id)));
      const cInvDue = allChildrenPendingFees
        .filter((f) => String(f.student_id) === c.id)
        .reduce((sum, f) => sum + Math.max(0, (Number(f.amount) || 0) - (Number(f.paid_amount) || 0)), 0);
      return {
        id: c.id,
        name: c.name,
        initials: c.initials,
        photo: c.photo,
        class: c.class,
        section: c.section,
        roll: c.roll,
        todayStatus: todayRec?.status || null,
        pendingDue: Math.max(Number(c.pendingDue) || 0, cInvDue),
      };
    });

    res.status(200).json({
      success: true,
      data: {
        activeChild: {
          id: child.id,
          name: child.name,
          class: child.class,
          section: child.section,
          roll: child.roll,
          student_id: child.student_id,
          photo: child.photo,
        },
        attendance: {
          todayStatus: todayAttendanceDoc?.status || null,
          rate: attRate,
          present,
          late,
          absent,
          leave,
          totalDays: monthAttendance.length,
        },
        finance: {
          pendingDue: totalDue,
          recentPaid: totalPaid,
          pendingInvoicesCount: pendingFees.length,
        },
        academic: {
          avgScore,
          resultsCount: resultsRaw.length,
          todayClassesCount: todayRoutine.length,
        },
        hifz: hifzLatest[0]
          ? {
              date: hifzLatest[0].date,
              sabak: hifzLatest[0].sabak || null,
              attendance: hifzLatest[0].attendance || "",
            }
          : null,
        todayRoutine,
        todayDayName,
        notices,
        allChildrenSummary,
      },
    });
  } catch (error) {
    console.error("Guardian getOverview error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   3. ACADEMICS (SUBJECTS & ROUTINE)
========================= */

const getChildSubjects = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { children } = await resolveGuardianAndChildren(db, req.user);
    const { child, denied } = pickTargetChild(children, req.query.student_id);

    if (denied) return res.status(403).json({ success: false, message: "Access denied" });
    if (!child) return res.status(200).json({ success: true, data: { subjects: [], child: null } });

    const subjectQuery = {
      madrasa_id: madrasaFilter,
      status: { $ne: "inactive" },
      ...(child.class_id ? { class_id: idFilter(child.class_id) } : {}),
    };

    const [subjects, routines, syllabi] = await Promise.all([
      db.collection("subjects").find(subjectQuery).sort({ name: 1 }).toArray(),
      child.class_id
        ? db
            .collection("class_routines")
            .find({
              madrasa_id: madrasaFilter,
              class_id: idFilter(child.class_id),
            })
            .toArray()
        : [],
      child.class_id
        ? db
            .collection("syllabuses")
            .find({
              madrasa_id: madrasaFilter,
              class_id: idFilter(child.class_id),
              status: { $ne: "inactive" },
            })
            .sort({ updated_at: -1, created_at: -1 })
            .toArray()
        : [],
    ]);

    // Map subject -> teacher from routines
    const teacherIdBySubject = new Map();
    routines.forEach((r) => {
      (r.periods || []).forEach((p) => {
        if (p.subject_id && p.teacher_id && !teacherIdBySubject.has(String(p.subject_id))) {
          teacherIdBySubject.set(String(p.subject_id), String(p.teacher_id));
        }
      });
    });

    const teacherOids = [...new Set([...teacherIdBySubject.values()].map(toObjectId).filter(Boolean))];
    const staffDocs = teacherOids.length
      ? await db.collection("staff").find({ _id: { $in: teacherOids } }).toArray()
      : [];
    const staffMap = Object.fromEntries(staffDocs.map((s) => [s._id.toString(), s.name]));

    const syllabusBySub = new Map();
    syllabi.forEach((sy) => {
      const key = String(sy.subject_id);
      if (!syllabusBySub.has(key)) {
        syllabusBySub.set(key, sy);
      }
    });

    const data = subjects.map((sub) => {
      const tid = teacherIdBySubject.get(sub._id.toString());
      const sy = syllabusBySub.get(sub._id.toString());
      return {
        id: sub._id.toString(),
        name: sub.name,
        code: sub.code || "",
        type: sub.type || "Core",
        className: child.class,
        teacher: (tid && staffMap[tid]) || "নির্ধারিত নয়",
        description: sy?.description || sy?.title || sub.description || "",
      };
    });

    res.status(200).json({
      success: true,
      data: {
        child: { id: child.id, name: child.name, class: child.class, section: child.section },
        subjects: data,
      },
    });
  } catch (error) {
    console.error("Guardian getChildSubjects error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getChildRoutine = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const madrasaOid = toObjectId(req.user.madrasa_id);
    const [{ children }, madrasaDoc] = await Promise.all([
      resolveGuardianAndChildren(db, req.user),
      madrasaOid ? db.collection("madrasas").findOne({ _id: madrasaOid }) : null,
    ]);
    const { child, denied } = pickTargetChild(children, req.query.student_id);

    if (denied) return res.status(403).json({ success: false, message: "Access denied" });

    const madrasaPayload = madrasaDoc
      ? {
          id: madrasaDoc._id.toString(),
          name: madrasaDoc.name || "",
          logo: madrasaDoc.logo || "",
          address: madrasaDoc.address || "",
          phone: madrasaDoc.phone || madrasaDoc.contact || "",
          email: madrasaDoc.email || "",
        }
      : null;

    if (!child || !child.class_id) {
      return res.status(200).json({
        success: true,
        data: { routines: [], child: child || null, madrasa: madrasaPayload },
      });
    }

    const routineQuery = {
      madrasa_id: madrasaFilter,
      class_id: idFilter(child.class_id),
    };
    if (child.section_id) {
      routineQuery.section_id = idFilter(child.section_id);
    }

    let routines = await db.collection("class_routines").find(routineQuery).toArray();
    if (!routines.length && child.section_id) {
      // Fallback to class-level routine if section-specific not configured
      routines = await db
        .collection("class_routines")
        .find({ madrasa_id: madrasaFilter, class_id: idFilter(child.class_id) })
        .toArray();
    }

    const allPeriods = routines.flatMap((r) => r.periods || []);
    const subIds = [...new Set(allPeriods.map((p) => toObjectId(p.subject_id)).filter(Boolean))];
    const teacherIds = [...new Set(allPeriods.map((p) => toObjectId(p.teacher_id)).filter(Boolean))];

    const [subDocs, staffDocs] = await Promise.all([
      subIds.length ? db.collection("subjects").find({ _id: { $in: subIds } }).toArray() : [],
      teacherIds.length ? db.collection("staff").find({ _id: { $in: teacherIds } }).toArray() : [],
    ]);

    const subMap = Object.fromEntries(
      subDocs.map((s) => [s._id.toString(), { name: s.name, code: s.code || "" }])
    );
    const staffMap = Object.fromEntries(
      staffDocs.map((s) => [
        s._id.toString(),
        {
          name: s.name,
          photo: s.photo || s.image || "",
          designation: s.designation || "",
        },
      ])
    );

    const formatted = routines.map((r) => {
      const normalizedDay = String(r.day || "").trim();
      const dayKey = normalizedDay === "Saturdy" ? "Saturday" : normalizedDay;
      const sortedPeriods = [...(r.periods || [])].sort((a, b) =>
        String(a.startTime || "").localeCompare(String(b.startTime || ""))
      );
      return {
        id: r._id.toString(),
        day: dayKey,
        periods: sortedPeriods.map((p) => {
          const sub = subMap[String(p.subject_id)];
          const staff = staffMap[String(p.teacher_id)];
          return {
            startTime: p.startTime || "",
            endTime: p.endTime || "",
            subject: sub?.name || "বিষয়",
            subjectCode: sub?.code || "",
            teacher: staff?.name || "নির্ধারিত নয়",
            teacherPhoto: staff?.photo || "",
            teacherDesignation: staff?.designation || "",
            roomNumber: p.roomNumber || "",
          };
        }),
      };
    });

    res.status(200).json({
      success: true,
      data: {
        madrasa: madrasaPayload,
        child: {
          id: child.id,
          name: child.name,
          class: child.class,
          section: child.section,
          roll: child.roll || "",
          photo: child.photo || "",
        },
        routines: formatted,
      },
    });
  } catch (error) {
    console.error("Guardian getChildRoutine error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   4. EXAMS & RESULTS
========================= */

const getChildExamSchedule = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { children } = await resolveGuardianAndChildren(db, req.user);
    const { child, denied } = pickTargetChild(children, req.query.student_id);

    if (denied) return res.status(403).json({ success: false, message: "Access denied" });
    if (!child || !child.class_id) {
      return res.status(200).json({ success: true, data: { schedules: [], exams: [], child: child || null } });
    }

    const [schedules, exams, examNames, subjects] = await Promise.all([
      db
        .collection("exam_schedules")
        .find({ madrasa_id: madrasaFilter, class_id: idFilter(child.class_id) })
        .sort({ exam_date: 1 })
        .toArray(),
      db
        .collection("exams")
        .find({ madrasa_id: madrasaFilter, class_id: idFilter(child.class_id) })
        .sort({ start_date: -1 })
        .toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      db
        .collection("subjects")
        .find({ madrasa_id: madrasaFilter, class_id: idFilter(child.class_id) })
        .toArray(),
    ]);

    const examNameMap = Object.fromEntries(examNames.map((e) => [e._id.toString(), e.name]));
    const examMap = Object.fromEntries(exams.map((e) => [e._id.toString(), e]));
    const subjectMap = Object.fromEntries(subjects.map((s) => [s._id.toString(), s.name]));

    const formatted = schedules.map((sch) => {
      const ex = examMap[String(sch.exam_id)];
      const examTitle =
        examNameMap[String(sch.exam_id)] ||
        (ex && examNameMap[String(ex.exam_name_id)]) ||
        "পরীক্ষা";
      return {
        id: sch._id.toString(),
        exam_id: sch.exam_id,
        examName: examTitle,
        subjectName: subjectMap[String(sch.subject_id)] || "Subject",
        exam_date: sch.exam_date,
        start_time: sch.start_time,
        end_time: sch.end_time,
        room_no: sch.room_no || "",
        full_marks: sch.full_marks ?? 100,
        pass_marks: sch.pass_marks ?? 33,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        child: { id: child.id, name: child.name, class: child.class, section: child.section },
        schedules: formatted,
      },
    });
  } catch (error) {
    console.error("Guardian getChildExamSchedule error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getChildExamResults = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { children } = await resolveGuardianAndChildren(db, req.user);
    const { child, denied } = pickTargetChild(children, req.query.student_id);

    if (denied) return res.status(403).json({ success: false, message: "Access denied" });
    if (!child) return res.status(200).json({ success: true, data: { results: [], exams: [], child: null } });

    const matchIds = studentMatchValues(child);

    const [results, examNames, exams, subjects, grades] = await Promise.all([
      db
        .collection("results")
        .find({ madrasa_id: madrasaFilter, student_id: { $in: matchIds } })
        .sort({ created_at: -1 })
        .toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("exams").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("subjects").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("grades").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const examNameMap = Object.fromEntries(examNames.map((e) => [e._id.toString(), e.name]));
    const examMap = Object.fromEntries(exams.map((e) => [e._id.toString(), e]));
    const subjectMap = Object.fromEntries(subjects.map((s) => [s._id.toString(), s.name]));
    const gradeMap = Object.fromEntries(grades.map((g) => [g._id.toString(), g]));

    const computeGrade = (marks, total) => {
      const pct = total > 0 ? (marks / total) * 100 : 0;
      if (grades.length > 0) {
        const matched = grades.find(
          (g) => pct >= Number(g.mark_from ?? g.minMarks ?? 0) && pct <= Number(g.mark_upto ?? g.maxMarks ?? 100)
        );
        if (matched) return { grade: matched.grade_name || matched.name, gpa: matched.grade_point ?? matched.gpa ?? null };
      }
      if (pct >= 80) return { grade: "A+", gpa: 5.0 };
      if (pct >= 70) return { grade: "A", gpa: 4.0 };
      if (pct >= 60) return { grade: "A-", gpa: 3.5 };
      if (pct >= 50) return { grade: "B", gpa: 3.0 };
      if (pct >= 40) return { grade: "C", gpa: 2.0 };
      if (pct >= 33) return { grade: "D", gpa: 1.0 };
      return { grade: "F", gpa: 0.0 };
    };

    const formatted = results.map((r) => {
      const ex = examMap[String(r.exam_id)];
      const examTitle =
        examNameMap[String(r.exam_id)] ||
        (ex && examNameMap[String(ex.exam_name_id)]) ||
        "পরীক্ষা";
      const gradeObj = r.grade_id ? gradeMap[String(r.grade_id)] : null;
      const computed = computeGrade(Number(r.marks_obtained) || 0, Number(r.total_marks) || 100);
      return {
        id: r._id.toString(),
        exam_id: String(r.exam_id),
        examName: examTitle,
        subjectName: subjectMap[String(r.subject_id)] || "Subject",
        marks_obtained: Number(r.marks_obtained) || 0,
        total_marks: Number(r.total_marks) || 100,
        grade: gradeObj?.grade_name || gradeObj?.name || computed.grade,
        gpa: gradeObj?.grade_point ?? computed.gpa,
        remarks: r.remarks || "",
      };
    });

    res.status(200).json({
      success: true,
      data: {
        child: { id: child.id, name: child.name, class: child.class, section: child.section, roll: child.roll },
        results: formatted,
      },
    });
  } catch (error) {
    console.error("Guardian getChildExamResults error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   5. ATTENDANCE
========================= */

const getChildAttendance = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { children } = await resolveGuardianAndChildren(db, req.user);
    const { child, denied } = pickTargetChild(children, req.query.student_id);

    if (denied) return res.status(403).json({ success: false, message: "Access denied" });
    if (!child) return res.status(200).json({ success: true, data: { records: [], summary: {}, child: null } });

    const now = new Date();
    const monthParam = req.query.month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const [yearStr, monthStr] = monthParam.split("-");
    const year = parseInt(yearStr, 10) || now.getFullYear();
    const monthIdx = (parseInt(monthStr, 10) || now.getMonth() + 1) - 1;

    const startDate = new Date(year, monthIdx, 1, 0, 0, 0);
    const endDate = new Date(year, monthIdx + 1, 0, 23, 59, 59, 999);

    const records = await db
      .collection("attendance")
      .find({
        madrasa_id: madrasaFilter,
        type: "student",
        student_id: { $in: studentMatchValues(child) },
        date: { $gte: startDate, $lte: endDate },
      })
      .sort({ date: 1 })
      .toArray();

    const summary = {
      present: records.filter((r) => r.status === "Present").length,
      absent: records.filter((r) => r.status === "Absent").length,
      late: records.filter((r) => r.status === "Late").length,
      leave: records.filter((r) => r.status === "Leave" || r.status === "Excused").length,
      total: records.length,
    };
    summary.rate = summary.total
      ? Math.round(((summary.present + summary.late) / summary.total) * 100)
      : 0;

    res.status(200).json({
      success: true,
      data: {
        month: monthParam,
        child: { id: child.id, name: child.name, class: child.class, section: child.section, roll: child.roll },
        summary,
        records: records.map((r) => ({
          id: r._id.toString(),
          date: r.date,
          day: new Date(r.date).getDate(),
          status: r.status,
          remarks: r.remarks || "",
        })),
      },
    });
  } catch (error) {
    console.error("Guardian getChildAttendance error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   6. FEES, DUES & PAYMENTS
========================= */

const getGuardianFees = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { children } = await resolveGuardianAndChildren(db, req.user);

    if (!children.length) {
      return res.status(200).json({
        success: true,
        data: { dues: [], transactions: [], summary: { totalDue: 0, totalPaid: 0 }, scope: "all" },
      });
    }

    const reqStudentId = req.query.student_id || "all";
    let targetChildren = children;
    if (reqStudentId !== "all") {
      const { child, denied } = pickTargetChild(children, reqStudentId);
      if (denied) return res.status(403).json({ success: false, message: "Access denied" });
      targetChildren = child ? [child] : [];
    }

    const targetIds = targetChildren.map((c) => c.id);
    const targetMatchIds = targetChildren.flatMap((c) => studentMatchValues(c));
    const childMap = Object.fromEntries(targetChildren.map((c) => [c.id, c]));

    const [studentFees, boardingBills, transportBills, transactions] = await Promise.all([
      db
        .collection("student_fees")
        .find({ madrasa_id: madrasaFilter, student_id: { $in: targetIds } })
        .sort({ created_at: -1 })
        .toArray(),
      db
        .collection("boarding_bills")
        .find({ madrasa_id: madrasaFilter, student_id: { $in: targetIds } })
        .sort({ created_at: -1 })
        .toArray(),
      db
        .collection("transport_bills")
        .find({ madrasa_id: madrasaFilter, student_id: { $in: targetIds } })
        .sort({ created_at: -1 })
        .toArray(),
      db
        .collection("transactions")
        .find({
          madrasa_id: madrasaFilter,
          category: "Fee",
          status: { $ne: "Voided" },
          is_voided: { $ne: true },
          $or: [
            { reference_id: { $in: targetMatchIds } },
            { student_id: { $in: targetMatchIds } },
          ],
        })
        .sort({ date: -1, created_at: -1 })
        .toArray(),
    ]);

    const dues = [
      ...studentFees.map((f) => {
        const c = childMap[String(f.student_id)];
        const remaining = Math.max(0, (Number(f.amount) || 0) - (Number(f.paid_amount) || 0));
        return {
          id: f._id.toString(),
          studentId: String(f.student_id),
          studentName: c?.name || "",
          studentClass: c?.class || "",
          title: `${f.head_name || "মাসিক ফি"}${f.month ? ` - ${f.month}` : ""}${f.year ? ` ${f.year}` : ""}`,
          category: "Academic",
          amount: Number(f.amount) || 0,
          paid: Number(f.paid_amount) || 0,
          due: remaining,
          status: f.status || (remaining === 0 ? "Paid" : "Unpaid"),
          period: `${f.month || ""} ${f.year || ""}`.trim(),
        };
      }),
      ...boardingBills.map((b) => {
        const c = childMap[String(b.student_id)];
        const dueAmt = Number(b.due_amount) ?? Math.max(0, (Number(b.net_amount) || 0) - (Number(b.paid_amount) || 0));
        return {
          id: b._id.toString(),
          studentId: String(b.student_id),
          studentName: c?.name || b.student_name || "",
          studentClass: c?.class || "",
          title: `বোর্ডিং বিল (${b.month || ""})`,
          category: "Boarding",
          amount: Number(b.net_amount || b.total_amount) || 0,
          paid: Number(b.paid_amount) || 0,
          due: dueAmt,
          status: b.status || (dueAmt === 0 ? "Paid" : "Unpaid"),
          period: b.month || "",
        };
      }),
      ...transportBills.map((tb) => {
        const c = childMap[String(tb.student_id)];
        const dueAmt = Number(tb.due_amount) ?? Math.max(0, (Number(tb.net_amount) || 0) - (Number(tb.paid_amount) || 0));
        return {
          id: tb._id.toString(),
          studentId: String(tb.student_id),
          studentName: c?.name || tb.student_name || "",
          studentClass: c?.class || "",
          title: `পরিবহন বিল (${tb.month || ""})`,
          category: "Transport",
          amount: Number(tb.net_amount || tb.amount) || 0,
          paid: Number(tb.paid_amount) || 0,
          due: dueAmt,
          status: tb.status || (dueAmt === 0 ? "Paid" : "Unpaid"),
          period: tb.month || "",
        };
      }),
    ];

    const invoiceDueTotal = dues.reduce((sum, d) => sum + (Number(d.due) || 0), 0);
    const studentBalanceDue = targetChildren.reduce((sum, c) => sum + (Number(c.pendingDue) || 0), 0);
    const totalDue = Math.max(invoiceDueTotal, studentBalanceDue);
    const totalPaid = transactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

    const formattedTx = transactions.map((t) => {
      const matchedChild = targetChildren.find(
        (c) => c.id === String(t.reference_id) || c.student_id === String(t.student_id)
      );
      return {
        id: t._id.toString(),
        receipt_no: t.receipt_no || `REC-${t._id.toString().slice(-6).toUpperCase()}`,
        studentId: matchedChild?.id || String(t.reference_id || ""),
        studentName: t.student_name || matchedChild?.name || "",
        studentRoll: t.student_roll || matchedChild?.roll || "",
        date: t.date || t.created_at,
        method: t.payment_method || "Cash",
        amount: Number(t.amount) || 0,
        discount: Number(t.discount) || 0,
        remaining_due: Number(t.remaining_due) || 0,
        months: t.months || [],
        year: t.year || "",
        fee_details: t.fee_details || [],
        description: t.description || "",
        status: "Paid",
      };
    });

    res.status(200).json({
      success: true,
      data: {
        scope: reqStudentId,
        dues,
        transactions: formattedTx,
        summary: {
          totalDue,
          totalPaid,
          pendingCount: dues.filter((d) => d.due > 0).length,
          studentBalanceDue,
        },
      },
    });
  } catch (error) {
    console.error("Guardian getGuardianFees error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   7. LEAVE APPLICATIONS
========================= */

const getLeaveApplications = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { dbUser, parent, children } = await resolveGuardianAndChildren(db, req.user);
    if (!parent) return res.status(404).json({ success: false, message: "Guardian not found" });

    const query = {
      madrasa_id: madrasaFilter,
      guardian_id: idFilter(parent._id),
    };

    if (req.query.student_id && req.query.student_id !== "all") {
      const { child, denied } = pickTargetChild(children, req.query.student_id);
      if (denied) return res.status(403).json({ success: false, message: "Access denied" });
      if (child) query.student_id = child.id;
    }

    const apps = await db
      .collection("leave_applications")
      .find(query)
      .sort({ created_at: -1 })
      .toArray();

    const childMap = Object.fromEntries(children.map((c) => [c.id, c]));

    res.status(200).json({
      success: true,
      data: apps.map((a) => ({
        ...a,
        id: a._id.toString(),
        studentName: a.studentName || childMap[String(a.student_id)]?.name || "",
        studentClass: a.studentClass || childMap[String(a.student_id)]?.class || "",
      })),
    });
  } catch (error) {
    console.error("Guardian getLeaveApplications error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const createLeaveApplication = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { dbUser, parent, children } = await resolveGuardianAndChildren(db, req.user);
    if (!parent) return res.status(404).json({ success: false, message: "Guardian not found" });

    const { child, denied } = pickTargetChild(children, req.body.student_id);
    if (denied || !child) {
      return res.status(403).json({ success: false, message: "Invalid student selected" });
    }

    const doc = {
      madrasa_id: req.user.madrasa_id,
      guardian_id: parent._id.toString(),
      guardianName: parent.fatherName || parent.motherName || "",
      student_id: child.id,
      studentName: child.name,
      studentClass: child.class,
      fromDate: req.body.fromDate,
      toDate: req.body.toDate,
      leaveType: req.body.leaveType || "Family",
      reason: req.body.reason,
      status: "Pending",
      appliedOn: new Date().toISOString().split("T")[0],
      created_at: Date.now(),
      updated_at: Date.now(),
    };

    const result = await db.collection("leave_applications").insertOne(doc);

    res.status(201).json({
      success: true,
      message: "ছুটির আবেদন সফলভাবে জমা হয়েছে",
      data: { ...doc, _id: result.insertedId, id: result.insertedId.toString() },
    });
  } catch (error) {
    console.error("Guardian createLeaveApplication error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteLeaveApplication = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { parent } = await resolveGuardianAndChildren(db, req.user);
    if (!parent) return res.status(404).json({ success: false, message: "Guardian not found" });

    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid ID" });
    }

    const existing = await db.collection("leave_applications").findOne({
      _id: new ObjectId(req.params.id),
      guardian_id: idFilter(parent._id),
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }
    if (existing.status !== "Pending") {
      return res.status(400).json({ success: false, message: "কেবল অপেক্ষমাণ আবেদন বাতিল করা যাবে" });
    }

    await db.collection("leave_applications").deleteOne({ _id: existing._id });
    res.status(200).json({ success: true, message: "আবেদন বাতিল করা হয়েছে" });
  } catch (error) {
    console.error("Guardian deleteLeaveApplication error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   8. NOTICES & COMMUNICATION
========================= */

const getGuardianNotices = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { parent } = await resolveGuardianAndChildren(db, req.user);

    const [exams, examNames, smsLogs, adminEventsNotices] = await Promise.all([
      db
        .collection("exams")
        .find({ madrasa_id: madrasaFilter })
        .sort({ start_date: -1 })
        .limit(10)
        .toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      parent
        ? db
            .collection("sms_logs")
            .find({
              madrasa_id: madrasaFilter,
              $or: [
                { phone: parent.contact },
                { recipient_phone: parent.contact },
                { target_group: { $in: ["all_guardians", "guardians", "all"] } },
              ],
            })
            .sort({ created_at: -1 })
            .limit(20)
            .toArray()
        : [],
      getPanelNoticeFeed(db, {
        madrasaId: req.user.madrasa_id,
        role: "guardian",
        includeCompleted: true,
        limit: 30,
      }),
    ]);

    const examNameMap = Object.fromEntries(examNames.map((e) => [e._id.toString(), e.name]));

    const notices = [
      ...adminEventsNotices.map((item) => ({
        id: item.id,
        title: item.title,
        summary: item.summary,
        date: item.date || item.created_at,
        time: item.time,
        location: item.location,
        attendees: item.attendees,
        type: item.type,
        kind: item.kind,
        priority: item.priority,
        status: item.status,
      })),
      ...smsLogs.map((s) => ({
        id: s._id.toString(),
        title: s.title || "মাদ্রাসা এসএমএস / বিজ্ঞপ্তি",
        summary: s.message || s.content || "",
        date: s.created_at || new Date(),
        type: "SMS / Alert",
        priority: "high",
      })),
      ...exams.map((ex) => ({
        id: ex._id.toString(),
        title: `${examNameMap[String(ex.exam_name_id)] || "পরীক্ষা"} (${ex.academic_year || ""})`,
        summary: `পরীক্ষা শুরুর তারিখ: ${new Date(ex.start_date).toLocaleDateString("bn-BD")} - শেষ: ${new Date(ex.end_date).toLocaleDateString("bn-BD")} (${ex.status})`,
        date: ex.start_date || ex.created_at,
        type: "Exam",
        priority: ex.status === "Ongoing" ? "high" : "medium",
      })),
    ];

    res.status(200).json({ success: true, data: notices });
  } catch (error) {
    console.error("Guardian getGuardianNotices error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getGuardianCommunication = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { dbUser, parent, children } = await resolveGuardianAndChildren(db, req.user);
    if (!parent) return res.status(404).json({ success: false, message: "Guardian not found" });

    const { child } = pickTargetChild(children, req.query.student_id);

    const [staffList, messages] = await Promise.all([
      db
        .collection("staff")
        .find({ madrasa_id: madrasaFilter, status: { $ne: "Inactive" } })
        .sort({ created_at: 1 })
        .toArray(),
      db
        .collection("guardian_messages")
        .find({
          madrasa_id: madrasaFilter,
          guardian_id: idFilter(parent._id),
        })
        .sort({ created_at: -1 })
        .limit(50)
        .toArray(),
    ]);

    const teachers = staffList.map((st) => ({
      id: st._id.toString(),
      name: st.name || "Teacher",
      designation: st.designation || st.role || "শিক্ষক",
      phone: st.phone || "",
      email: st.email || "",
      photo: st.photo || "",
    }));

    res.status(200).json({
      success: true,
      data: {
        child: child ? { id: child.id, name: child.name, class: child.class } : null,
        teachers,
        messages: messages.map((m) => ({
          ...m,
          id: m._id.toString(),
        })),
      },
    });
  } catch (error) {
    console.error("Guardian getGuardianCommunication error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const sendGuardianMessage = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { dbUser, parent, children } = await resolveGuardianAndChildren(db, req.user);
    if (!parent) return res.status(404).json({ success: false, message: "Guardian not found" });

    let child = null;
    if (req.body.student_id) {
      const picked = pickTargetChild(children, req.body.student_id);
      if (picked.denied) return res.status(403).json({ success: false, message: "Access denied" });
      child = picked.child;
    }

    const doc = {
      madrasa_id: req.user.madrasa_id,
      guardian_id: parent._id.toString(),
      guardianName: parent.fatherName || parent.motherName || "",
      guardianPhone: parent.contact || "",
      student_id: child?.id || "",
      studentName: child?.name || "",
      teacher_id: req.body.teacher_id || "",
      recipient_name: req.body.recipient_name || "মাদ্রাসা অফিস / শিক্ষক",
      subject: req.body.subject || "",
      category: req.body.category || "General",
      message: req.body.message,
      sender: "guardian",
      status: "Sent",
      created_at: Date.now(),
    };

    const result = await db.collection("guardian_messages").insertOne(doc);

    res.status(201).json({
      success: true,
      message: "বার্তা সফলভাবে পাঠানো হয়েছে",
      data: { ...doc, _id: result.insertedId, id: result.insertedId.toString() },
    });
  } catch (error) {
    console.error("Guardian sendGuardianMessage error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   ROUTE REGISTRATION
========================= */

router.get("/profile", getGuardianProfile);
router.put("/profile", validate(updateProfileSchema), updateGuardianProfile);
router.put("/change-password", validate(changePasswordSchema), changeGuardianPassword);

router.get("/overview", getGuardianOverview);
router.get("/academics/subjects", getChildSubjects);
router.get("/academics/routine", getChildRoutine);
router.get("/exams/schedule", getChildExamSchedule);
router.get("/exams/results", getChildExamResults);
router.get("/attendance", getChildAttendance);
router.get("/fees", getGuardianFees);

router.get("/leave-applications", getLeaveApplications);
router.post("/leave-applications", validate(leaveApplicationSchema), createLeaveApplication);
router.delete("/leave-applications/:id", deleteLeaveApplication);

router.get("/notices", getGuardianNotices);
router.get("/communication", getGuardianCommunication);
router.post("/communication", validate(sendMessageSchema), sendGuardianMessage);

module.exports = router;
