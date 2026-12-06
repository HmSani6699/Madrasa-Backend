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
router.use(rbacMiddleware(["teacher", "admin", "talimat", "mohtamim"]));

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

const idSetFilter = (ids) => {
  const values = [];
  ids.forEach((id) => {
    if (!id) return;
    values.push(String(id));
    const oid = toObjectId(id);
    if (oid) values.push(oid);
  });
  return values;
};

const getBangladeshNow = () => {
  const now = new Date();
  const bdString = now.toLocaleString("en-US", { timeZone: "Asia/Dhaka" });
  return new Date(bdString);
};

const getTodayDateStrBD = () => {
  const bd = getBangladeshNow();
  const y = bd.getFullYear();
  const m = String(bd.getMonth() + 1).padStart(2, "0");
  const d = String(bd.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const parseTimeToMinutes = (timeStr) => {
  if (!timeStr) return null;
  const clean = String(timeStr).trim();
  const ampmMatch = clean.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    const mer = ampmMatch[3].toUpperCase();
    if (mer === "PM" && h !== 12) h += 12;
    if (mer === "AM" && h === 12) h = 0;
    return h * 60 + m;
  }
  const hmMatch = clean.match(/^(\d{1,2}):(\d{2})/);
  if (hmMatch) {
    return parseInt(hmMatch[1], 10) * 60 + parseInt(hmMatch[2], 10);
  }
  return null;
};

const resolveTeacherContext = async (db, reqUser) => {
  const madrasaFilter = getMadrasaFilter(reqUser.madrasa_id);
  const dbUser = await db.collection("users").findOne({ _id: toObjectId(reqUser.userId) });
  if (!dbUser) return { dbUser: null, staff: null, assignedClassIds: [], assignedSectionIds: [], assignedSubjectIds: [] };

  let staff = null;
  if (dbUser.reference_id && toObjectId(dbUser.reference_id)) {
    staff = await db.collection("staff").findOne({ _id: toObjectId(dbUser.reference_id) });
  }
  if (!staff) {
    staff = await db.collection("staff").findOne({
      madrasa_id: madrasaFilter,
      userId: { $in: [dbUser._id, dbUser._id.toString()] },
    });
  }
  if (!staff && (dbUser.phone || dbUser.email || dbUser.username)) {
    const orClauses = [];
    if (dbUser.phone) orClauses.push({ phone: dbUser.phone });
    if (dbUser.email) orClauses.push({ email: dbUser.email });
    if (dbUser.username) orClauses.push({ phone: dbUser.username });
    if (orClauses.length) {
      staff = await db.collection("staff").findOne({ madrasa_id: madrasaFilter, $or: orClauses });
    }
  }

  const assignedClassSet = new Set();
  const assignedSectionSet = new Set();
  const assignedSubjectSet = new Set();

  if (staff) {
    const staffIdValues = idSetFilter([staff._id]);
    const [teacherClasses, teacherSections, teacherRoutines] = await Promise.all([
      db.collection("classes").find({ madrasa_id: madrasaFilter, classTeacher_id: { $in: staffIdValues } }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter, teacher_id: { $in: staffIdValues } }).toArray(),
      db.collection("class_routines").find({ madrasa_id: madrasaFilter, "periods.teacher_id": { $in: staffIdValues } }).toArray(),
    ]);

    teacherClasses.forEach((c) => assignedClassSet.add(c._id.toString()));
    teacherSections.forEach((s) => {
      assignedSectionSet.add(s._id.toString());
      if (s.class_id) assignedClassSet.add(String(s.class_id));
    });

    const staffIdStr = staff._id.toString();
    teacherRoutines.forEach((r) => {
      const matchingPeriods = (r.periods || []).filter((p) => {
        const pid = p.teacher_id?._id ? p.teacher_id._id.toString() : String(p.teacher_id || "");
        return pid === staffIdStr;
      });
      if (matchingPeriods.length > 0) {
        if (r.class_id) assignedClassSet.add(String(r.class_id));
        if (r.section_id) assignedSectionSet.add(String(r.section_id));
        matchingPeriods.forEach((p) => {
          if (p.subject_id) assignedSubjectSet.add(String(p.subject_id));
        });
      }
    });
  }

  return {
    dbUser,
    staff,
    assignedClassIds: [...assignedClassSet],
    assignedSectionIds: [...assignedSectionSet],
    assignedSubjectIds: [...assignedSubjectSet],
  };
};

/* =========================
   VALIDATION SCHEMAS
========================= */

const updateProfileSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).optional(),
  phone: Joi.string().trim().allow("", null).max(30).optional(),
  email: Joi.string().trim().email({ tlds: false }).allow("", null).optional(),
  address: Joi.string().trim().allow("", null).max(500).optional(),
  bloodGroup: Joi.string().trim().allow("", null).max(20).optional(),
  dob: Joi.string().allow("", null).optional(),
  qualification: Joi.string().trim().allow("", null).max(200).optional(),
  totalExperience: Joi.string().trim().allow("", null).max(100).optional(),
  photo: Joi.string().allow("", null).optional(),
  signature: Joi.string().allow("", null).optional(),
  facebook: Joi.string().allow("", null).optional(),
  twitter: Joi.string().allow("", null).optional(),
  linkedin: Joi.string().allow("", null).optional(),
});

const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().required(),
  newPassword: Joi.string().min(6).max(100).required(),
});

const homeworkSchema = Joi.object({
  class_id: Joi.string().required(),
  section_id: Joi.string().allow("", null).default(""),
  subject_id: Joi.string().required(),
  title: Joi.string().trim().min(1).required(),
  description: Joi.string().allow("").default(""),
  assignedDate: Joi.date().default(() => new Date()),
  dueDate: Joi.date().required(),
  attachment: Joi.string().allow("").default(""),
  status: Joi.string().valid("active", "completed", "draft").default("active"),
});

const evaluationSchema = Joi.object({
  evaluations: Joi.array()
    .items(
      Joi.object({
        student_id: Joi.string().required(),
        status: Joi.string().valid("Submitted", "Pending", "Incomplete", "Late", "Checked").required(),
        remarks: Joi.string().allow("").default(""),
      })
    )
    .required(),
});

const gradebookSaveSchema = Joi.object({
  exam_id: Joi.string().required(),
  class_id: Joi.string().required(),
  subject_id: Joi.string().required(),
  total_marks: Joi.number().min(1).default(100),
  entries: Joi.array()
    .items(
      Joi.object({
        student_id: Joi.string().required(),
        marks_obtained: Joi.number().min(0).required(),
        remarks: Joi.string().allow("").default(""),
      })
    )
    .min(1)
    .required(),
});

const leaveStatusSchema = Joi.object({
  status: Joi.string().valid("Approved", "Rejected", "Pending").required(),
  teacherRemarks: Joi.string().allow("").max(500).default(""),
});

const sendMessageSchema = Joi.object({
  guardian_id: Joi.string().required(),
  student_id: Joi.string().allow("", null).default(""),
  subject: Joi.string().trim().allow("").max(200).default(""),
  category: Joi.string().valid("Academic", "Finance", "Attendance", "Hifz", "General").default("General"),
  message: Joi.string().trim().min(1).max(2000).required(),
});

const syllabusSchema = Joi.object({
  class_id: Joi.string().required(),
  subject_id: Joi.string().required(),
  description: Joi.string().allow("").required(),
});

/* =========================
   1. DASHBOARD OVERVIEW
========================= */

const getTeacherOverview = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { staff, assignedClassIds, assignedSubjectIds } = await resolveTeacherContext(db, req.user);

    const bdNow = getBangladeshNow();
    const todayDayName = DAY_NAMES[bdNow.getDay()];
    const currentMinutes = bdNow.getHours() * 60 + bdNow.getMinutes();
    const todayStr = getTodayDateStrBD();
    const todayStart = new Date(`${todayStr}T00:00:00.000Z`);
    const todayEnd = new Date(`${todayStr}T23:59:59.999Z`);

    const staffIdValues = staff ? idSetFilter([staff._id]) : [];

    const [
      allClasses,
      allSections,
      allSubjects,
      todayRoutines,
      totalStudentsCount,
      assignedStudentsCount,
      activeHomework,
      pendingLeavesCount,
      guardianMessages,
      todayAttendance,
      upcomingExams,
      smsLogs,
      hifzSettings,
    ] = await Promise.all([
      db.collection("classes").find({ madrasa_id: madrasaFilter, status: { $ne: "inactive" } }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("subjects").find({ madrasa_id: madrasaFilter, status: { $ne: "inactive" } }).toArray(),
      db
        .collection("class_routines")
        .find({
          madrasa_id: madrasaFilter,
          day: todayDayName,
          ...(staff ? { "periods.teacher_id": { $in: staffIdValues } } : {}),
        })
        .toArray(),
      db.collection("students").countDocuments({ madrasa_id: madrasaFilter, admissionStatus: { $ne: "Inactive" } }),
      assignedClassIds.length
        ? db.collection("students").countDocuments({
            madrasa_id: madrasaFilter,
            admissionStatus: { $ne: "Inactive" },
            class_id: { $in: idSetFilter(assignedClassIds) },
          })
        : Promise.resolve(0),
      db
        .collection("homework")
        .find({
          madrasa_id: madrasaFilter,
          ...(staff ? { teacher_id: { $in: staffIdValues } } : {}),
        })
        .sort({ created_at: -1 })
        .limit(5)
        .toArray(),
      db.collection("leave_applications").countDocuments({ madrasa_id: madrasaFilter, status: "Pending" }),
      db
        .collection("guardian_messages")
        .find({
          madrasa_id: madrasaFilter,
          sender: "guardian",
          ...(staff ? { $or: [{ teacher_id: staff._id.toString() }, { teacher_id: "" }] } : {}),
        })
        .sort({ created_at: -1 })
        .limit(5)
        .toArray(),
      db
        .collection("attendance")
        .find({
          madrasa_id: madrasaFilter,
          type: "student",
          date: { $gte: todayStart, $lte: todayEnd },
          ...(assignedClassIds.length ? { class_id: { $in: idSetFilter(assignedClassIds) } } : {}),
        })
        .toArray(),
      db
        .collection("exams")
        .find({ madrasa_id: madrasaFilter, status: { $in: ["Scheduled", "Ongoing"] } })
        .sort({ start_date: 1 })
        .limit(4)
        .toArray(),
      db
        .collection("sms_logs")
        .find({
          madrasa_id: madrasaFilter,
          $or: [
            { target_group: { $in: ["all_teachers", "teachers", "staff", "all"] } },
            ...(staff?.phone ? [{ phone: staff.phone }, { recipient_phone: staff.phone }] : []),
          ],
        })
        .sort({ created_at: -1 })
        .limit(4)
        .toArray(),
      db.collection("hifz_settings").findOne({ madrasa_id: madrasaFilter }),
    ]);

    const classMap = Object.fromEntries(allClasses.map((c) => [c._id.toString(), c.name]));
    const sectionMap = Object.fromEntries(allSections.map((s) => [s._id.toString(), s.name]));
    const subjectMap = Object.fromEntries(allSubjects.map((s) => [s._id.toString(), s.name]));

    const staffIdStr = staff?._id?.toString();
    const todaySchedule = [];
    todayRoutines.forEach((routine) => {
      (routine.periods || []).forEach((p) => {
        const pTeacherStr = p.teacher_id?._id ? p.teacher_id._id.toString() : String(p.teacher_id || "");
        if (staffIdStr && pTeacherStr !== staffIdStr) return;

        const startMins = parseTimeToMinutes(p.startTime);
        const endMins = parseTimeToMinutes(p.endTime);
        let status = "upcoming";
        if (startMins !== null && endMins !== null) {
          if (currentMinutes > endMins) status = "finished";
          else if (currentMinutes >= startMins && currentMinutes <= endMins) status = "ongoing";
        }

        todaySchedule.push({
          id: `${routine._id}-${p.startTime}`,
          class_id: String(routine.class_id || ""),
          section_id: String(routine.section_id || ""),
          className: classMap[String(routine.class_id)] || "শ্রেণি",
          sectionName: sectionMap[String(routine.section_id)] || "",
          subject: subjectMap[String(p.subject_id)] || "বিষয়",
          startTime: p.startTime,
          endTime: p.endTime,
          roomNumber: p.roomNumber || p.roomNo || "",
          status,
        });
      });
    });

    todaySchedule.sort((a, b) => (parseTimeToMinutes(a.startTime) || 0) - (parseTimeToMinutes(b.startTime) || 0));

    const examNameIds = [...new Set(upcomingExams.map((e) => toObjectId(e.exam_name_id)).filter(Boolean))];
    const examNames = examNameIds.length
      ? await db.collection("exam_names").find({ _id: { $in: examNameIds } }).toArray()
      : [];
    const examNameMap = Object.fromEntries(examNames.map((e) => [e._id.toString(), e.name]));

    const adminEventsNotices = await getPanelNoticeFeed(db, {
      madrasaId: req.user.madrasa_id,
      role: req.user.role || "teacher",
      limit: 5,
    });

    const notices = [
      ...adminEventsNotices.map((item) => ({
        id: item.id,
        title: item.title,
        summary: item.summary,
        date: item.date || item.created_at,
        time: item.time,
        location: item.location,
        type: item.type,
        kind: item.kind,
        priority: item.priority,
        status: item.status,
      })),
      ...upcomingExams.map((ex) => ({
        id: ex._id.toString(),
        title: examNameMap[String(ex.exam_name_id)] || "আসন্ন পরীক্ষা",
        summary: `শুরু: ${new Date(ex.start_date).toLocaleDateString("bn-BD")} (${ex.status})`,
        date: ex.start_date,
        type: "Exam",
        priority: ex.status === "Ongoing" ? "high" : "medium",
      })),
      ...smsLogs.map((log) => ({
        id: log._id.toString(),
        title: log.title || "মাদ্রাসা বিজ্ঞপ্তি",
        summary: log.message || log.content || "",
        date: log.created_at || new Date(),
        type: "Notice",
        priority: "medium",
      })),
    ].slice(0, 6);

    const presentToday = todayAttendance.filter((a) => a.status === "Present" || a.status === "Late").length;
    const absentToday = todayAttendance.filter((a) => a.status === "Absent").length;

    res.status(200).json({
      success: true,
      data: {
        teacher: staff
          ? {
              id: staff._id.toString(),
              name: staff.name,
              designation: staff.designation || "শিক্ষক",
              department: staff.department || "",
              employeeID: staff.employeeID || "",
              photo: staff.photo || "",
              phone: staff.phone || "",
              email: staff.email || "",
            }
          : {
              name: req.user.name || req.user.username || "সম্মানিত শিক্ষক",
              designation: req.user.role === "admin" ? "অ্যাডমিন" : "শিক্ষক",
            },
        stats: {
          assignedClasses: assignedClassIds.length || allClasses.length,
          assignedSubjects: assignedSubjectIds.length || allSubjects.length,
          myStudents: assignedClassIds.length ? assignedStudentsCount : totalStudentsCount,
          totalStudents: totalStudentsCount,
          todayClassesCount: todaySchedule.length,
          pendingLeavesCount,
          guardianMessagesCount: guardianMessages.length,
          activeHomeworkCount: activeHomework.length,
        },
        todayAttendanceSummary: {
          markedCount: todayAttendance.length,
          present: presentToday,
          absent: absentToday,
        },
        todayDayName,
        todayDateStr: todayStr,
        todaySchedule,
        recentHomework: activeHomework.map((hw) => ({
          id: hw._id.toString(),
          title: hw.title,
          className: classMap[String(hw.class_id)] || "",
          subjectName: subjectMap[String(hw.subject_id)] || "",
          dueDate: hw.dueDate,
        })),
        recentMessages: guardianMessages.map((m) => ({
          id: m._id.toString(),
          guardianName: m.guardianName || "অভিভাবক",
          studentName: m.studentName || "",
          subject: m.subject || "",
          message: m.message,
          created_at: m.created_at,
        })),
        notices,
        hasHifzModule: Boolean(hifzSettings?.hifz_class_ids?.length > 0),
      },
    });
  } catch (error) {
    console.error("Teacher getOverview error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   2. PROFILE & PASSWORD
========================= */

const getTeacherProfile = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { dbUser, staff, assignedClassIds, assignedSubjectIds } = await resolveTeacherContext(db, req.user);
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const portalSettings = await db.collection("portal_settings").findOne({ madrasa_id: madrasaFilter });

    const madrasa = req.madrasa;
    const madrasaProfile = {
      name: portalSettings?.branding?.name || madrasa?.name || "",
      address: portalSettings?.contact?.address || madrasa?.address || "",
      phone: portalSettings?.contact?.phone || madrasa?.phone || "",
      email: portalSettings?.contact?.email || madrasa?.contact_email || madrasa?.email || "",
      logo: portalSettings?.branding?.logo || madrasa?.logo || "",
      slug: madrasa?.slug || "",
      madrasa_code: madrasa?.madrasa_code || "",
    };

    let salarySetup = null;
    if (staff) {
      salarySetup = await db.collection("salary_setups").findOne({
        staff_id: { $in: idSetFilter([staff._id]) },
        status: "active",
      });
    }

    res.status(200).json({
      success: true,
      data: {
        profile: staff
          ? {
              id: staff._id.toString(),
              employeeID: staff.employeeID || "",
              name: staff.name || "",
              role: staff.role || "Teacher",
              designation: staff.designation || "শিক্ষক",
              department: staff.department || "",
              joinDate: staff.joinDate || null,
              qualification: staff.qualification || "",
              totalExperience: staff.totalExperience || "",
              gender: staff.gender || "",
              bloodGroup: staff.bloodGroup || "",
              dob: staff.dob || null,
              phone: staff.phone || "",
              email: staff.email || dbUser?.email || "",
              address: staff.address || "",
              photo: staff.photo || "",
              signature: staff.signature || dbUser?.signature || "",
              socialLinks: staff.socialLinks || {},
              paymentDetails: staff.paymentDetails || {},
              status: staff.status || "Active",
            }
          : {
              id: dbUser?._id?.toString() || "",
              name: dbUser?.name || dbUser?.username || "Teacher",
              email: dbUser?.email || "",
              phone: dbUser?.phone || "",
              role: req.user.role,
              designation: req.user.role === "admin" ? "অ্যাডমিন" : "শিক্ষক",
              photo: dbUser?.photo || dbUser?.avatar || "",
              signature: dbUser?.signature || "",
              status: "Active",
            },
        stats: {
          assignedClasses: assignedClassIds.length,
          assignedSubjects: assignedSubjectIds.length,
          totalSalary: salarySetup?.total_salary || 0,
        },
        madrasa: madrasaProfile,
      },
    });
  } catch (error) {
    console.error("Teacher getProfile error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateTeacherProfile = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { dbUser, staff } = await resolveTeacherContext(db, req.user);

    if (!staff) {
      if (!dbUser) {
        return res.status(404).json({ success: false, message: "শিক্ষকের স্টাফ প্রোফাইল পাওয়া যায়নি" });
      }
      const userUpdates = { updated_at: Date.now() };
      if (req.body.name !== undefined) userUpdates.name = req.body.name;
      if (req.body.email !== undefined) userUpdates.email = req.body.email;
      if (req.body.phone !== undefined) userUpdates.phone = req.body.phone;
      if (req.body.photo !== undefined) {
        userUpdates.avatar = req.body.photo || "";
        userUpdates.photo = req.body.photo || "";
      }
      if (req.body.signature !== undefined) {
        userUpdates.signature = req.body.signature || "";
      }
      await db.collection("users").updateOne({ _id: dbUser._id }, { $set: userUpdates });

      return res.status(200).json({
        success: true,
        message: "প্রোফাইল সফলভাবে হালনাগাদ করা হয়েছে",
      });
    }

    const { facebook, twitter, linkedin, ...rest } = req.body;
    const updates = {
      ...rest,
      socialLinks: {
        facebook: facebook ?? staff.socialLinks?.facebook ?? "",
        twitter: twitter ?? staff.socialLinks?.twitter ?? "",
        linkedin: linkedin ?? staff.socialLinks?.linkedin ?? "",
      },
      updated_at: Date.now(),
    };

    await db.collection("staff").updateOne({ _id: staff._id }, { $set: updates });

    if (dbUser) {
      const userUpdates = { updated_at: Date.now() };
      if (req.body.name !== undefined) userUpdates.name = req.body.name;
      if (req.body.email !== undefined) userUpdates.email = req.body.email;
      if (req.body.phone !== undefined) userUpdates.phone = req.body.phone;
      if (req.body.photo !== undefined) {
        userUpdates.avatar = req.body.photo || "";
        userUpdates.photo = req.body.photo || "";
      }
      if (req.body.signature !== undefined) {
        userUpdates.signature = req.body.signature || "";
      }
      await db.collection("users").updateOne({ _id: dbUser._id }, { $set: userUpdates });
    }

    res.status(200).json({
      success: true,
      message: "প্রোফাইল সফলভাবে হালনাগাদ করা হয়েছে",
    });
  } catch (error) {
    console.error("Teacher updateProfile error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const changeTeacherPassword = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { currentPassword, newPassword } = req.body;
    const dbUser = await db.collection("users").findOne({ _id: toObjectId(req.user.userId) });

    if (!dbUser) {
      return res.status(404).json({ success: false, message: "ব্যবহারকারী পাওয়া যায়নি" });
    }

    const isMatch = await authService.comparePassword(currentPassword, dbUser.password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "বর্তমান পাসওয়ার্ডটি সঠিক নয়" });
    }

    const hashedPassword = await authService.hashPassword(newPassword);
    await db.collection("users").updateOne(
      { _id: dbUser._id },
      { $set: { password: hashedPassword, updated_at: Date.now() } }
    );

    res.status(200).json({ success: true, message: "পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে" });
  } catch (error) {
    console.error("Teacher changePassword error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   3. MY SCHEDULE & SUBJECTS
========================= */

const getTeacherSchedule = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { staff } = await resolveTeacherContext(db, req.user);

    const requestedTeacherId = req.query.teacher_id || staff?._id?.toString() || null;
    const showAll = req.query.scope === "all" || !requestedTeacherId;

    const filter = { madrasa_id: madrasaFilter };
    if (!showAll && requestedTeacherId) {
      filter["periods.teacher_id"] = { $in: idSetFilter([requestedTeacherId]) };
    }

    const [routines, classes, sections, subjects, staffList] = await Promise.all([
      db.collection("class_routines").find(filter).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("subjects").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("staff").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
    const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s.name]));
    const subjectMap = Object.fromEntries(subjects.map((s) => [s._id.toString(), s.name]));
    const staffMap = Object.fromEntries(staffList.map((s) => [s._id.toString(), s.name]));

    const periods = [];
    routines.forEach((routine) => {
      (routine.periods || []).forEach((p, idx) => {
        const pTeacherId = p.teacher_id?._id ? p.teacher_id._id.toString() : String(p.teacher_id || "");
        if (!showAll && requestedTeacherId && pTeacherId !== String(requestedTeacherId)) return;

        periods.push({
          id: `${routine._id}_${idx}`,
          day: routine.day,
          class_id: String(routine.class_id || ""),
          className: classMap[String(routine.class_id)] || "শ্রেণি",
          section_id: String(routine.section_id || ""),
          sectionName: sectionMap[String(routine.section_id)] || "",
          subject_id: String(p.subject_id || ""),
          subjectName: subjectMap[String(p.subject_id)] || "বিষয়",
          teacher_id: pTeacherId,
          teacherName: staffMap[pTeacherId] || "শিক্ষক",
          startTime: p.startTime,
          endTime: p.endTime,
          roomNumber: p.roomNumber || p.roomNo || "",
        });
      });
    });

    periods.sort((a, b) => (parseTimeToMinutes(a.startTime) || 0) - (parseTimeToMinutes(b.startTime) || 0));

    res.status(200).json({
      success: true,
      data: {
        periods,
        teacher: staff ? { id: staff._id.toString(), name: staff.name } : null,
        teachers: ["admin", "talimat", "mohtamim"].includes(req.user.role)
          ? staffList.map((s) => ({ id: s._id.toString(), name: s.name, designation: s.designation || "" }))
          : [],
      },
    });
  } catch (error) {
    console.error("Teacher getSchedule error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getTeacherSubjects = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { staff, assignedSubjectIds, assignedClassIds } = await resolveTeacherContext(db, req.user);

    const [subjects, classes, sections, routines, syllabi, studentCounts] = await Promise.all([
      db.collection("subjects").find({ madrasa_id: madrasaFilter, status: { $ne: "inactive" } }).sort({ name: 1 }).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("class_routines").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("syllabuses").find({ madrasa_id: madrasaFilter }).toArray(),
      db
        .collection("students")
        .aggregate([
          { $match: { madrasa_id: madrasaFilter, admissionStatus: { $ne: "Inactive" } } },
          { $group: { _id: { $toString: "$class_id" }, count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
    const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s.name]));
    const studentCountByClass = Object.fromEntries(studentCounts.map((row) => [String(row._id || ""), row.count || 0]));
    const syllabusMap = new Map(syllabi.map((sy) => [`${sy.class_id}_${sy.subject_id}`, sy]));

    const staffIdStr = staff?._id?.toString();
    const periodsPerSubject = new Map();
    routines.forEach((r) => {
      (r.periods || []).forEach((p) => {
        const subId = String(p.subject_id || "");
        const pTeacher = p.teacher_id?._id ? p.teacher_id._id.toString() : String(p.teacher_id || "");
        if (!staffIdStr || pTeacher === staffIdStr) {
          periodsPerSubject.set(subId, (periodsPerSubject.get(subId) || 0) + 1);
        }
      });
    });

    const assignedSet = new Set(assignedSubjectIds);
    const assignedClassSet = new Set(assignedClassIds);

    const formatted = subjects.map((sub) => {
      const subId = sub._id.toString();
      const classId = String(sub.class_id || "");
      const syllabus = syllabusMap.get(`${classId}_${subId}`) || null;
      const isMine = assignedSet.has(subId) || (assignedClassSet.has(classId) && periodsPerSubject.has(subId));
      return {
        id: subId,
        name: sub.name,
        code: sub.code || "",
        class_id: classId,
        className: classMap[classId] || "সকল শ্রেণি",
        sectionName: sectionMap[String(sub.section_id || "")] || "",
        type: sub.type || "আবশ্যিক",
        enrolledStudents: studentCountByClass[classId] || 0,
        periodsPerWeek: periodsPerSubject.get(subId) || 0,
        isAssignedToMe: isMine,
        syllabus: syllabus
          ? { id: syllabus._id.toString(), description: syllabus.description || "", updated_at: syllabus.updated_at }
          : null,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        subjects: formatted,
        hasAssignedFilter: assignedSet.size > 0,
      },
    });
  } catch (error) {
    console.error("Teacher getSubjects error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const upsertSubjectSyllabus = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { class_id, subject_id, description } = req.body;

    const existing = await db.collection("syllabuses").findOne({
      madrasa_id: madrasaFilter,
      class_id,
      subject_id,
    });

    if (existing) {
      await db.collection("syllabuses").updateOne(
        { _id: existing._id },
        { $set: { description, updated_at: Date.now() } }
      );
    } else {
      await db.collection("syllabuses").insertOne({
        madrasa_id: req.user.madrasa_id,
        class_id,
        subject_id,
        description,
        status: "active",
        created_at: Date.now(),
        updated_at: Date.now(),
      });
    }

    res.status(200).json({ success: true, message: "সিলেবাস সংরক্ষণ করা হয়েছে" });
  } catch (error) {
    console.error("Teacher upsertSyllabus error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   4. STUDENTS DIRECTORY & SUMMARY
========================= */

const getTeacherStudents = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { class_id, section_id, search } = req.query;

    const query = {
      madrasa_id: madrasaFilter,
      admissionStatus: { $ne: "Inactive" },
    };

    if (class_id && class_id !== "all") {
      query.class_id = { $in: idSetFilter([class_id]) };
    }
    if (section_id && section_id !== "all") {
      query.section_id = { $in: idSetFilter([section_id]) };
    }
    if (search && search.trim()) {
      const rx = { $regex: search.trim(), $options: "i" };
      query.$or = [{ firstName: rx }, { lastName: rx }, { name: rx }, { student_id: rx }, { roll_number: rx }];
    }

    const [students, classes, sections] = await Promise.all([
      db.collection("students").find(query).sort({ roll_number: 1, firstName: 1 }).limit(300).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const guardianIds = [...new Set(students.map((s) => toObjectId(s.guardian_id)).filter(Boolean))];
    const parents = guardianIds.length
      ? await db.collection("parents").find({ _id: { $in: guardianIds } }).toArray()
      : [];

    const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
    const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s.name]));
    const parentMap = Object.fromEntries(parents.map((p) => [p._id.toString(), p]));

    const formatted = students.map((st) => {
      const fullName = [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student";
      const parent = parentMap[String(st.guardian_id)] || null;
      return {
        id: st._id.toString(),
        student_id: st.student_id || "",
        name: fullName,
        roll: st.roll_number || "",
        gender: st.gender || "",
        bloodGroup: st.bloodGroup || "",
        photo: st.photo || "",
        class_id: String(st.class_id || ""),
        className: classMap[String(st.class_id)] || "—",
        section_id: String(st.section_id || ""),
        sectionName: sectionMap[String(st.section_id)] || "",
        guardian_id: parent?._id?.toString() || String(st.guardian_id || ""),
        guardianName: parent?.fatherName || parent?.motherName || "—",
        guardianPhone: parent?.contact || parent?.motherContact || "",
        status: st.admissionStatus || "Active",
      };
    });

    res.status(200).json({
      success: true,
      data: {
        students: formatted,
        classes: classes.map((c) => ({ id: c._id.toString(), name: c.name })),
        sections: sections.map((s) => ({
          id: s._id.toString(),
          name: s.name,
          class_id: String(s.class_id || s.classId || ""),
        })),
      },
    });
  } catch (error) {
    console.error("Teacher getStudents error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getStudentQuickSummary = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const sid = toObjectId(req.params.studentId);
    if (!sid) return res.status(400).json({ success: false, message: "Invalid student ID" });

    const student = await db.collection("students").findOne({ _id: sid, madrasa_id: madrasaFilter });
    if (!student) return res.status(404).json({ success: false, message: "Student not found" });

    const matchIds = [student._id, student._id.toString(), student.student_id].filter(Boolean);

    const [attDocs, results, hifzLatest, examNames, subjects] = await Promise.all([
      db.collection("attendance").find({ madrasa_id: madrasaFilter, type: "student", student_id: { $in: matchIds } }).toArray(),
      db.collection("results").find({ madrasa_id: madrasaFilter, student_id: { $in: matchIds } }).sort({ created_at: -1 }).limit(10).toArray(),
      db.collection("hifz_daily_entries").find({ madrasa_id: madrasaFilter, student_id: student._id.toString() }).sort({ date: -1 }).limit(1).toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("subjects").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const present = attDocs.filter((a) => a.status === "Present" || a.status === "Late").length;
    const absent = attDocs.filter((a) => a.status === "Absent").length;
    const rate = attDocs.length ? Math.round((present / attDocs.length) * 100) : null;

    const examMap = Object.fromEntries(examNames.map((e) => [e._id.toString(), e.name]));
    const subMap = Object.fromEntries(subjects.map((s) => [s._id.toString(), s.name]));

    res.status(200).json({
      success: true,
      data: {
        attendance: { total: attDocs.length, present, absent, rate },
        results: results.map((r) => ({
          id: r._id.toString(),
          examName: examMap[String(r.exam_id)] || "পরীক্ষা",
          subjectName: subMap[String(r.subject_id)] || "বিষয়",
          marks_obtained: r.marks_obtained,
          total_marks: r.total_marks,
        })),
        hifz: hifzLatest[0] || null,
      },
    });
  } catch (error) {
    console.error("Teacher getStudentSummary error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   5. ATTENDANCE REPORT
========================= */

const getTeacherAttendanceReport = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { class_id, section_id, month } = req.query;

    const now = getBangladeshNow();
    const targetMonth = month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const [yearStr, monthStr] = targetMonth.split("-");
    const year = parseInt(yearStr, 10);
    const monthNum = parseInt(monthStr, 10);
    const daysInMonth = new Date(year, monthNum, 0).getDate();

    const startDate = new Date(year, monthNum - 1, 1, 0, 0, 0);
    const endDate = new Date(year, monthNum - 1, daysInMonth, 23, 59, 59, 999);

    const studentQuery = { madrasa_id: madrasaFilter, admissionStatus: { $ne: "Inactive" } };
    if (class_id && class_id !== "all") studentQuery.class_id = { $in: idSetFilter([class_id]) };
    if (section_id && section_id !== "all") studentQuery.section_id = { $in: idSetFilter([section_id]) };

    const attQuery = {
      madrasa_id: madrasaFilter,
      type: "student",
      date: { $gte: startDate, $lte: endDate },
    };
    if (class_id && class_id !== "all") attQuery.class_id = { $in: idSetFilter([class_id]) };
    if (section_id && section_id !== "all") attQuery.section_id = { $in: idSetFilter([section_id]) };

    const [students, records, classes, sections] = await Promise.all([
      db.collection("students").find(studentQuery).sort({ roll_number: 1, firstName: 1 }).toArray(),
      db.collection("attendance").find(attQuery).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
    const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s.name]));

    const reportRows = students.map((st) => {
      const ids = new Set([st._id.toString(), st.student_id].filter(Boolean).map(String));
      const stRecords = records.filter((r) => ids.has(String(r.student_id?._id || r.student_id)));
      const present = stRecords.filter((r) => r.status === "Present").length;
      const late = stRecords.filter((r) => r.status === "Late").length;
      const absent = stRecords.filter((r) => r.status === "Absent").length;
      const leave = stRecords.filter((r) => r.status === "Leave" || r.status === "Excused").length;
      const totalMarked = stRecords.length;
      const rate = totalMarked > 0 ? Math.round(((present + late) / totalMarked) * 100) : 0;

      return {
        id: st._id.toString(),
        name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student",
        roll: st.roll_number || "—",
        className: classMap[String(st.class_id)] || "—",
        sectionName: sectionMap[String(st.section_id)] || "",
        totalMarked,
        present,
        late,
        absent,
        leave,
        rate,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        month: targetMonth,
        rows: reportRows,
        summary: {
          totalStudents: reportRows.length,
          totalPresent: reportRows.reduce((s, r) => s + r.present, 0),
          totalAbsent: reportRows.reduce((s, r) => s + r.absent, 0),
          totalLate: reportRows.reduce((s, r) => s + r.late, 0),
          avgRate: reportRows.length
            ? Math.round(reportRows.reduce((s, r) => s + r.rate, 0) / reportRows.length)
            : 0,
        },
      },
    });
  } catch (error) {
    console.error("Teacher attendanceReport error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   6. HOMEWORK & EVALUATION
========================= */

const getTeacherHomework = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { class_id, subject_id } = req.query;

    const query = { madrasa_id: madrasaFilter };
    if (class_id && class_id !== "all") query.class_id = { $in: idSetFilter([class_id]) };
    if (subject_id && subject_id !== "all") query.subject_id = { $in: idSetFilter([subject_id]) };

    const [homeworks, classes, sections, subjects, studentCounts] = await Promise.all([
      db.collection("homework").find(query).sort({ created_at: -1 }).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("subjects").find({ madrasa_id: madrasaFilter }).toArray(),
      db
        .collection("students")
        .aggregate([
          { $match: { madrasa_id: madrasaFilter, admissionStatus: { $ne: "Inactive" } } },
          { $group: { _id: { $toString: "$class_id" }, count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
    const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s.name]));
    const subjectMap = Object.fromEntries(subjects.map((s) => [s._id.toString(), s.name]));
    const countMap = Object.fromEntries(studentCounts.map((c) => [String(c._id || ""), c.count || 0]));

    const data = homeworks.map((hw) => {
      const evaluations = Array.isArray(hw.evaluations) ? hw.evaluations : [];
      const submittedCount = evaluations.filter((e) => ["Submitted", "Checked", "Late"].includes(e.status)).length;
      const totalStudents = countMap[String(hw.class_id)] || 0;
      return {
        ...hw,
        id: hw._id.toString(),
        className: classMap[String(hw.class_id)] || "—",
        sectionName: sectionMap[String(hw.section_id)] || "",
        subjectName: subjectMap[String(hw.subject_id)] || "—",
        submittedCount,
        totalStudents,
        evaluatedCount: evaluations.length,
      };
    });

    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Teacher getHomework error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const createTeacherHomework = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { staff } = await resolveTeacherContext(db, req.user);

    const doc = {
      ...req.body,
      teacher_id: staff?._id?.toString() || req.user.userId,
      teacherName: staff?.name || req.user.name || "শিক্ষক",
      madrasa_id: req.user.madrasa_id,
      evaluations: [],
      created_at: Date.now(),
      updated_at: Date.now(),
    };

    const result = await db.collection("homework").insertOne(doc);
    res.status(201).json({
      success: true,
      message: "বাড়ির কাজ সফলভাবে যুক্ত করা হয়েছে",
      data: { ...doc, _id: result.insertedId, id: result.insertedId.toString() },
    });
  } catch (error) {
    console.error("Teacher createHomework error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateTeacherHomework = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const hwId = toObjectId(req.params.id);
    if (!hwId) return res.status(400).json({ success: false, message: "Invalid homework ID" });

    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const result = await db.collection("homework").updateOne(
      { _id: hwId, madrasa_id: madrasaFilter },
      { $set: { ...req.body, updated_at: Date.now() } }
    );

    if (!result.matchedCount) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }
    res.status(200).json({ success: true, message: "বাড়ির কাজ হালনাগাদ হয়েছে" });
  } catch (error) {
    console.error("Teacher updateHomework error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const deleteTeacherHomework = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const hwId = toObjectId(req.params.id);
    if (!hwId) return res.status(400).json({ success: false, message: "Invalid homework ID" });

    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const result = await db.collection("homework").deleteOne({ _id: hwId, madrasa_id: madrasaFilter });

    if (!result.deletedCount) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }
    res.status(200).json({ success: true, message: "বাড়ির কাজ মুছে ফেলা হয়েছে" });
  } catch (error) {
    console.error("Teacher deleteHomework error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getHomeworkEvaluation = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const hwId = toObjectId(req.params.id);
    if (!hwId) return res.status(400).json({ success: false, message: "Invalid homework ID" });

    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const hw = await db.collection("homework").findOne({ _id: hwId, madrasa_id: madrasaFilter });
    if (!hw) return res.status(404).json({ success: false, message: "Homework not found" });

    const studentQuery = {
      madrasa_id: madrasaFilter,
      admissionStatus: { $ne: "Inactive" },
      class_id: { $in: idSetFilter([hw.class_id]) },
    };
    if (hw.section_id) {
      studentQuery.section_id = { $in: idSetFilter([hw.section_id]) };
    }

    const students = await db.collection("students").find(studentQuery).sort({ roll_number: 1, firstName: 1 }).toArray();
    const evalMap = new Map((hw.evaluations || []).map((e) => [String(e.student_id), e]));

    const missingPhotoUserIds = students
      .filter((st) => !(st.photo || st.image || st.avatar))
      .map((st) => toObjectId(st.userId))
      .filter(Boolean);
    const linkedUsers = missingPhotoUserIds.length
      ? await db
          .collection("users")
          .find({ _id: { $in: missingPhotoUserIds } }, { projection: { avatar: 1, photo: 1 } })
          .toArray()
      : [];
    const userPhotoMap = new Map(
      linkedUsers.map((u) => [u._id.toString(), u.avatar || u.photo || ""])
    );

    const rows = students.map((st) => {
      const ev = evalMap.get(st._id.toString());
      const userPhoto = st.userId ? userPhotoMap.get(String(st.userId)) || "" : "";
      return {
        student_id: st._id.toString(),
        name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student",
        roll: st.roll_number || "—",
        photo: st.photo || st.image || st.avatar || userPhoto || "",
        status: ev?.status || "Pending",
        remarks: ev?.remarks || "",
      };
    });

    res.status(200).json({
      success: true,
      data: {
        homework: { id: hw._id.toString(), title: hw.title, dueDate: hw.dueDate },
        students: rows,
      },
    });
  } catch (error) {
    console.error("Teacher getHomeworkEvaluation error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const saveHomeworkEvaluation = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const hwId = toObjectId(req.params.id);
    if (!hwId) return res.status(400).json({ success: false, message: "Invalid homework ID" });

    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const result = await db.collection("homework").updateOne(
      { _id: hwId, madrasa_id: madrasaFilter },
      { $set: { evaluations: req.body.evaluations, updated_at: Date.now() } }
    );

    if (!result.matchedCount) {
      return res.status(404).json({ success: false, message: "Homework not found" });
    }
    res.status(200).json({ success: true, message: "মূল্যায়ন সংরক্ষণ করা হয়েছে" });
  } catch (error) {
    console.error("Teacher saveHomeworkEvaluation error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   7. EXAM SCHEDULE & GRADEBOOK
========================= */

const getTeacherExamSchedule = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { exam_id, class_id } = req.query;

    const query = { madrasa_id: madrasaFilter };
    if (exam_id && exam_id !== "all") query.exam_id = { $in: idSetFilter([exam_id]) };
    if (class_id && class_id !== "all") query.class_id = { $in: idSetFilter([class_id]) };

    const [schedules, exams, examNames, classes, subjects] = await Promise.all([
      db.collection("exam_schedules").find(query).sort({ exam_date: 1, start_time: 1 }).toArray(),
      db.collection("exams").find({ madrasa_id: madrasaFilter }).sort({ start_date: -1 }).toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter }).sort({ name: 1 }).toArray(),
      db.collection("subjects").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const examNameMap = Object.fromEntries(examNames.map((en) => [en._id.toString(), en.name]));
    const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
    const subjectMap = Object.fromEntries(subjects.map((s) => [s._id.toString(), s.name]));

    const examMap = Object.fromEntries(
      exams.map((ex) => [
        ex._id.toString(),
        examNameMap[String(ex.exam_name_id)] || ex.name || "পরীক্ষা",
      ])
    );

    const formatted = schedules.map((sch) => ({
      id: sch._id.toString(),
      exam_id: String(sch.exam_id || ""),
      examName: examNameMap[String(sch.exam_id)] || examMap[String(sch.exam_id)] || "পরীক্ষা",
      class_id: String(sch.class_id || ""),
      className: classMap[String(sch.class_id)] || "—",
      subject_id: String(sch.subject_id || ""),
      subjectName: subjectMap[String(sch.subject_id)] || "—",
      exam_date: sch.exam_date,
      start_time: sch.start_time,
      end_time: sch.end_time,
      room_no: sch.room_no || "",
      full_marks: sch.full_marks || 100,
      pass_marks: sch.pass_marks || 33,
    }));

    res.status(200).json({
      success: true,
      data: {
        schedules: formatted,
        examNames: examNames.map((e) => ({ id: e._id.toString(), name: e.name })),
        classes: classes.map((c) => ({ id: c._id.toString(), name: c.name })),
      },
    });
  } catch (error) {
    console.error("Teacher getExamSchedule error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getTeacherGradebook = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { exam_id, class_id, subject_id } = req.query;

    if (!exam_id || !class_id || !subject_id) {
      return res.status(400).json({ success: false, message: "পরীক্ষা, শ্রেণি এবং বিষয় নির্বাচন করুন" });
    }

    const [students, results, grades, schedule] = await Promise.all([
      db
        .collection("students")
        .find({
          madrasa_id: madrasaFilter,
          admissionStatus: { $ne: "Inactive" },
          class_id: { $in: idSetFilter([class_id]) },
        })
        .sort({ roll_number: 1, firstName: 1 })
        .toArray(),
      db
        .collection("results")
        .find({
          madrasa_id: madrasaFilter,
          exam_id: { $in: idSetFilter([exam_id]) },
          class_id: { $in: idSetFilter([class_id]) },
          subject_id: { $in: idSetFilter([subject_id]) },
        })
        .toArray(),
      db.collection("grades").find({ madrasa_id: madrasaFilter }).sort({ min_marks: -1 }).toArray(),
      db.collection("exam_schedules").findOne({
        madrasa_id: madrasaFilter,
        exam_id: { $in: idSetFilter([exam_id]) },
        class_id: { $in: idSetFilter([class_id]) },
        subject_id: { $in: idSetFilter([subject_id]) },
      }),
    ]);

    const resultMap = new Map(results.map((r) => [String(r.student_id), r]));
    const defaultTotalMarks = Number(schedule?.full_marks || results[0]?.total_marks || 100);
    const passMarks = Number(schedule?.pass_marks || 33);

    const rows = students.map((st) => {
      const existing = resultMap.get(st._id.toString());
      return {
        student_id: st._id.toString(),
        student_code: st.student_id || "",
        name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student",
        roll: st.roll_number || "—",
        result_id: existing ? existing._id.toString() : null,
        marks_obtained: existing ? existing.marks_obtained : "",
        total_marks: existing ? existing.total_marks : defaultTotalMarks,
        remarks: existing ? existing.remarks || "" : "",
      };
    });

    res.status(200).json({
      success: true,
      data: {
        rows,
        total_marks: defaultTotalMarks,
        pass_marks: passMarks,
        grades: grades.map((g) => ({
          id: g._id.toString(),
          name: g.name,
          grade_point: g.grade_point,
          min_marks: g.min_marks,
          max_marks: g.max_marks,
        })),
      },
    });
  } catch (error) {
    console.error("Teacher getGradebook error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const saveTeacherGradebook = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { exam_id, class_id, subject_id, total_marks, entries } = req.body;

    const grades = await db.collection("grades").find({ madrasa_id: madrasaFilter }).toArray();

    let savedCount = 0;
    for (const entry of entries) {
      const obtained = Number(entry.marks_obtained);
      const pct = total_marks > 0 ? (obtained / total_marks) * 100 : 0;
      const matchedGrade = grades.find((g) => pct >= g.min_marks && pct <= g.max_marks);

      const filter = {
        madrasa_id: req.user.madrasa_id,
        student_id: entry.student_id,
        exam_id,
        subject_id,
      };

      await db.collection("results").updateOne(
        filter,
        {
          $set: {
            madrasa_id: req.user.madrasa_id,
            student_id: entry.student_id,
            exam_id,
            class_id,
            subject_id,
            marks_obtained: obtained,
            total_marks: Number(total_marks),
            grade_id: matchedGrade ? matchedGrade._id.toString() : "",
            remarks: entry.remarks || "",
            updated_at: Date.now(),
          },
          $setOnInsert: { created_at: Date.now() },
        },
        { upsert: true }
      );
      savedCount++;
    }

    res.status(200).json({
      success: true,
      message: `${savedCount} জন শিক্ষার্থীর নম্বর সংরক্ষণ করা হয়েছে`,
      savedCount,
    });
  } catch (error) {
    console.error("Teacher saveGradebook error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   8. STUDENT LEAVE APPLICATIONS
========================= */

const getTeacherLeaveApplications = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { status } = req.query;

    const query = { madrasa_id: madrasaFilter };
    if (status && status !== "all") query.status = status;

    const apps = await db.collection("leave_applications").find(query).sort({ created_at: -1 }).limit(100).toArray();

    res.status(200).json({
      success: true,
      data: apps.map((a) => ({
        ...a,
        id: a._id.toString(),
      })),
    });
  } catch (error) {
    console.error("Teacher getLeaveApplications error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const updateLeaveApplicationStatus = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const appId = toObjectId(req.params.id);
    if (!appId) return res.status(400).json({ success: false, message: "Invalid application ID" });

    const { staff } = await resolveTeacherContext(db, req.user);
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);

    const result = await db.collection("leave_applications").updateOne(
      { _id: appId, madrasa_id: madrasaFilter },
      {
        $set: {
          status: req.body.status,
          teacherRemarks: req.body.teacherRemarks || "",
          reviewedBy: staff?.name || req.user.name || "শিক্ষক",
          reviewedAt: Date.now(),
          updated_at: Date.now(),
        },
      }
    );

    if (!result.matchedCount) {
      return res.status(404).json({ success: false, message: "Leave application not found" });
    }

    res.status(200).json({
      success: true,
      message:
        req.body.status === "Approved"
          ? "ছুটির আবেদন অনুমোদন করা হয়েছে"
          : req.body.status === "Rejected"
          ? "ছুটির আবেদন প্রত্যাখ্যান করা হয়েছে"
          : "আবেদনের অবস্থা হালনাগাদ হয়েছে",
    });
  } catch (error) {
    console.error("Teacher updateLeaveStatus error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   9. NOTICES & GUARDIAN COMMUNICATION
========================= */

const getTeacherNotices = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { staff } = await resolveTeacherContext(db, req.user);

    const [exams, examNames, smsLogs, adminEventsNotices] = await Promise.all([
      db.collection("exams").find({ madrasa_id: madrasaFilter }).sort({ start_date: -1 }).limit(15).toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      db
        .collection("sms_logs")
        .find({
          madrasa_id: madrasaFilter,
          $or: [
            { target_group: { $in: ["all_teachers", "teachers", "staff", "all"] } },
            ...(staff?.phone ? [{ phone: staff.phone }, { recipient_phone: staff.phone }] : []),
          ],
        })
        .sort({ created_at: -1 })
        .limit(20)
        .toArray(),
      getPanelNoticeFeed(db, {
        madrasaId: req.user.madrasa_id,
        role: req.user.role || "teacher",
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
        title: s.title || "মাদ্রাসা বিজ্ঞপ্তি / এসএমএস",
        summary: s.message || s.content || "",
        date: s.created_at || new Date(),
        type: "Notice",
        priority: "high",
      })),
      ...exams.map((ex) => ({
        id: ex._id.toString(),
        title: `${examNameMap[String(ex.exam_name_id)] || "পরীক্ষা"} (${ex.academic_year || ""})`,
        summary: `শুরু: ${new Date(ex.start_date).toLocaleDateString("bn-BD")} - শেষ: ${new Date(ex.end_date).toLocaleDateString("bn-BD")} (${ex.status})`,
        date: ex.start_date || ex.created_at,
        type: "Exam",
        priority: ex.status === "Ongoing" ? "high" : "medium",
      })),
    ];

    res.status(200).json({ success: true, data: notices });
  } catch (error) {
    console.error("Teacher getNotices error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getTeacherMessages = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { staff } = await resolveTeacherContext(db, req.user);

    const msgQuery = { madrasa_id: madrasaFilter };
    if (staff && req.user.role === "teacher") {
      msgQuery.$or = [{ teacher_id: staff._id.toString() }, { teacher_id: "" }, { teacher_id: null }];
    }

    const [messages, parents, students] = await Promise.all([
      db.collection("guardian_messages").find(msgQuery).sort({ created_at: -1 }).limit(100).toArray(),
      db.collection("parents").find({ madrasa_id: madrasaFilter }).sort({ fatherName: 1 }).limit(200).toArray(),
      db.collection("students").find({ madrasa_id: madrasaFilter, admissionStatus: { $ne: "Inactive" } }).limit(300).toArray(),
    ]);

    const studentByGuardian = new Map();
    students.forEach((st) => {
      const gid = String(st.guardian_id || "");
      if (!gid) return;
      if (!studentByGuardian.has(gid)) studentByGuardian.set(gid, []);
      studentByGuardian.get(gid).push({
        id: st._id.toString(),
        name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student",
        roll: st.roll_number || "",
      });
    });

    res.status(200).json({
      success: true,
      data: {
        messages: messages.map((m) => ({
          ...m,
          id: m._id.toString(),
        })),
        guardians: parents.map((p) => ({
          id: p._id.toString(),
          name: p.fatherName || p.motherName || "অভিভাবক",
          phone: p.contact || p.motherContact || "",
          children: studentByGuardian.get(p._id.toString()) || [],
        })),
      },
    });
  } catch (error) {
    console.error("Teacher getMessages error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const sendTeacherMessage = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { staff } = await resolveTeacherContext(db, req.user);
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);

    const guardianOid = toObjectId(req.body.guardian_id);
    if (!guardianOid) return res.status(400).json({ success: false, message: "Invalid guardian ID" });

    const parent = await db.collection("parents").findOne({ _id: guardianOid, madrasa_id: madrasaFilter });
    if (!parent) return res.status(404).json({ success: false, message: "Guardian not found" });

    let studentName = "";
    if (req.body.student_id && toObjectId(req.body.student_id)) {
      const st = await db.collection("students").findOne({ _id: toObjectId(req.body.student_id) });
      if (st) studentName = [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "";
    }

    const senderName = staff?.name || req.user.name || "শিক্ষক";

    const doc = {
      madrasa_id: req.user.madrasa_id,
      guardian_id: parent._id.toString(),
      guardianName: parent.fatherName || parent.motherName || "অভিভাবক",
      guardianPhone: parent.contact || "",
      student_id: req.body.student_id || "",
      studentName,
      teacher_id: staff?._id?.toString() || req.user.userId,
      recipient_name: `${senderName} (${staff?.designation || "শিক্ষক"})`,
      subject: req.body.subject || "",
      category: req.body.category || "General",
      message: req.body.message,
      sender: "teacher",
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
    console.error("Teacher sendMessage error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   10. MY SALARY & PAYSLIPS
========================= */

const getTeacherSalary = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const { dbUser, staff } = await resolveTeacherContext(db, req.user);
    const selectedYear = parseInt(req.query.year, 10) || getBangladeshNow().getFullYear();

    if (!staff) {
      return res.status(200).json({
        success: true,
        data: {
          staff: null,
          salarySetup: null,
          records: [],
          advanceBalance: 0,
          summary: { netSalary: 0, totalEarnedYear: 0, totalPending: 0, lastPaymentDate: null, lastPaymentMethod: "" },
        },
      });
    }

    const staffIds = idSetFilter([staff._id]);
    const [salarySetup, monthlySalaries, legacyPayments, advances, transactions] = await Promise.all([
      db.collection("salary_setups").findOne({ staff_id: { $in: staffIds }, status: "active" }),
      db.collection("monthly_salaries").find({ staff_id: { $in: staffIds }, year: selectedYear }).sort({ month: -1 }).toArray(),
      db.collection("salary_payments").find({ staff_id: { $in: staffIds }, year: selectedYear }).sort({ month: -1 }).toArray(),
      db.collection("salary_advances").find({ staff_id: { $in: staffIds }, status: "active" }).toArray(),
      db.collection("payroll_transactions").find({ staff_id: { $in: staffIds } }).sort({ created_at: -1 }).limit(12).toArray(),
    ]);

    const txByMonthlyId = new Map();
    transactions.forEach((tx) => {
      if (tx.monthly_salary_id && !txByMonthlyId.has(String(tx.monthly_salary_id))) {
        txByMonthlyId.set(String(tx.monthly_salary_id), tx);
      }
    });

    const records = monthlySalaries.length
      ? monthlySalaries.map((ms) => {
          const tx = txByMonthlyId.get(ms._id.toString());
          return {
            ...ms,
            id: ms._id.toString(),
            payment_method: tx?.payment_method || (ms.paid_amount > 0 ? "Cash" : "—"),
            payment_date: ms.last_payment_date || tx?.created_at || null,
          };
        })
      : legacyPayments.map((lp) => ({
          id: lp._id.toString(),
          _id: lp._id,
          month: lp.month,
          year: lp.year,
          basic_salary: lp.gross_salary || 0,
          house_rent: 0,
          medical_allowance: 0,
          transport_allowance: 0,
          other_allowance: 0,
          gross_salary: lp.gross_salary || 0,
          bonus: 0,
          absent_deduction: lp.deductions || 0,
          advance_deduction: 0,
          net_payable: lp.net_salary || 0,
          paid_amount: lp.status === "paid" ? lp.net_salary || 0 : 0,
          remaining_due: lp.status === "paid" ? 0 : lp.net_salary || 0,
          status: lp.status || "paid",
          payment_method: lp.payment_method || "Cash",
          payment_date: lp.payment_date || lp.created_at,
          created_at: lp.created_at,
        }));

    const advanceBalance = advances.reduce((sum, a) => sum + (Number(a.balance) || 0), 0);
    const totalEarnedYear = records.reduce((sum, r) => sum + (Number(r.paid_amount) || 0), 0);
    const totalPending = records.reduce((sum, r) => sum + (Number(r.remaining_due) || 0), 0);
    const latestPaid = records.find((r) => Number(r.paid_amount) > 0);

    res.status(200).json({
      success: true,
      data: {
        staff: {
          id: staff._id.toString(),
          name: staff.name,
          employeeID: staff.employeeID || "",
          designation: staff.designation || "শিক্ষক",
          department: staff.department || "",
          signature: staff.signature || dbUser?.signature || "",
          status: staff.status || "Active",
        },
        salarySetup: salarySetup || null,
        records,
        advanceBalance,
        summary: {
          netSalary: Number(salarySetup?.total_salary || records[0]?.net_payable || 0),
          totalEarnedYear,
          totalPending,
          lastPaymentDate: latestPaid?.payment_date || null,
          lastPaymentMethod: latestPaid?.payment_method || "",
        },
      },
    });
  } catch (error) {
    console.error("Teacher getSalary error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/* =========================
   ROUTE REGISTRATION
========================= */

router.get("/overview", getTeacherOverview);
router.get("/profile", getTeacherProfile);
router.put("/profile", validate(updateProfileSchema), updateTeacherProfile);
router.put("/change-password", validate(changePasswordSchema), changeTeacherPassword);

router.get("/schedule", getTeacherSchedule);
router.get("/subjects", getTeacherSubjects);
router.put("/syllabus", validate(syllabusSchema), upsertSubjectSyllabus);

router.get("/students", getTeacherStudents);
router.get("/students/:studentId/summary", getStudentQuickSummary);
router.get("/attendance-report", getTeacherAttendanceReport);

router.get("/homework", getTeacherHomework);
router.post("/homework", validate(homeworkSchema), createTeacherHomework);
router.put("/homework/:id", validate(homeworkSchema), updateTeacherHomework);
router.delete("/homework/:id", deleteTeacherHomework);
router.get("/homework/:id/evaluation", getHomeworkEvaluation);
router.put("/homework/:id/evaluation", validate(evaluationSchema), saveHomeworkEvaluation);

router.get("/exam-schedule", getTeacherExamSchedule);
router.get("/gradebook", getTeacherGradebook);
router.post("/gradebook/save", validate(gradebookSaveSchema), saveTeacherGradebook);

router.get("/leave-applications", getTeacherLeaveApplications);
router.patch("/leave-applications/:id/status", validate(leaveStatusSchema), updateLeaveApplicationStatus);

router.get("/notices", getTeacherNotices);
router.get("/messages", getTeacherMessages);
router.post("/messages", validate(sendMessageSchema), sendTeacherMessage);

router.get("/salary", getTeacherSalary);

module.exports = router;
