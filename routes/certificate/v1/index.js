const router = require("express").Router();
const root = process.cwd();
const Joi = require("joi");
const { ObjectId } = require("mongodb");

const validate = require(`${root}/middleware/validate`);
const authMiddleware = require(`${root}/middleware/authenticate`);
const tenantMiddleware = require(`${root}/middleware/tenantMiddleware`);
const rbacMiddleware = require(`${root}/middleware/rbacMiddleware`);
const mongoConnect = require(`${root}/services/mongo-connect`);

router.use(["/print-templates", "/cards", "/certificates"], authMiddleware, tenantMiddleware);

const staffRoles = ["admin", "mohtamim", "talimat", "teacher", "accountant", "super_admin"];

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

const buildIdFilter = (id) => {
  if (!id) return null;
  const oid = toObjectId(id);
  return oid ? { $in: [oid, oid.toString()] } : String(id);
};

const formatStudentName = (s) =>
  `${s?.firstName || ""} ${s?.lastName || ""}`.trim() || s?.name || "Unnamed Student";

const generateCertificateSerial = async (db, madrasaFilter, prefix = "CERT") => {
  const year = new Date().getFullYear();
  const count = await db.collection("certificates").countDocuments({ madrasa_id: madrasaFilter });
  const seq = String(count + 1).padStart(4, "0");
  const rand = Math.floor(10 + Math.random() * 90);
  return `${prefix}-${year}-${seq}-${rand}`;
};

/* =========================
   VALIDATION SCHEMAS
========================= */

const printTemplateSchema = Joi.object({
  category: Joi.string().valid("id_card", "admit_card", "certificate").required(),
  target_type: Joi.string().valid("student", "employee", "all").default("student"),
  name: Joi.string().trim().min(1).max(120).required(),
  title: Joi.string().trim().allow("").default(""),
  arabic_title: Joi.string().trim().allow("").default(""),
  subtitle: Joi.string().trim().allow("").default(""),
  preset_key: Joi.string().trim().default("emerald_mihrab"),
  layout: Joi.string().valid("vertical", "horizontal", "portrait", "landscape").default("vertical"),
  paper_mode: Joi.string().allow("").default("a4_grid"),
  primary_color: Joi.string().trim().default("#123628"),
  secondary_color: Joi.string().trim().default("#1C7D5A"),
  accent_color: Joi.string().trim().default("#EAB33C"),
  text_color: Joi.string().trim().default("#ffffff"),
  paper_bg: Joi.string().trim().default("#ffffff"),
  fields: Joi.array().items(Joi.string()).default([]),
  show_photo: Joi.boolean().default(true),
  show_qr: Joi.boolean().default(true),
  show_barcode: Joi.boolean().default(false),
  show_back_side: Joi.boolean().default(true),
  show_watermark: Joi.boolean().default(true),
  show_arabic_header: Joi.boolean().default(true),
  show_bismillah: Joi.boolean().default(true),
  show_subject_table: Joi.boolean().default(true),
  show_room_no: Joi.boolean().default(true),
  show_seat_no: Joi.boolean().default(true),
  certificate_type: Joi.string().trim().allow("").default(""),
  body_template: Joi.string().allow("").default(""),
  instructions: Joi.array().items(Joi.string().allow("")).default([]),
  left_sign_label: Joi.string().allow("").default("শ্রেণি শিক্ষক"),
  middle_sign_label: Joi.string().allow("").default("নাজিমে তালিমাত"),
  right_sign_label: Joi.string().allow("").default("মুহতামিম / অধ্যক্ষ"),
  back_note: Joi.string().allow("").default("কার্ডটি হারিয়ে গেলে অনুগ্রহ করে মাদ্রাসা অফিসে জমা দিন।"),
  established_year: Joi.string().allow("").default(""),
  valid_thru: Joi.string().allow("").default(""),
  is_default: Joi.boolean().default(false),
  status: Joi.string().valid("active", "draft").default("active"),
});

const certificateIssueSchema = Joi.object({
  target_type: Joi.string().valid("student", "employee").default("student"),
  target_id: Joi.string().optional(),
  student_id: Joi.string().optional(),
  employee_id: Joi.string().optional(),
  type: Joi.string().trim().min(1).required(),
  template_id: Joi.string().allow("", null).default(""),
  preset_key: Joi.string().allow("").default("royal_gold"),
  issue_date: Joi.date().default(Date.now),
  custom_data: Joi.object().unknown(true).default({}),
  body_text: Joi.string().allow("").default(""),
  remarks: Joi.string().allow("").default(""),
}).or("target_id", "student_id", "employee_id");

const bulkCertificateSchema = Joi.object({
  target_type: Joi.string().valid("student", "employee").required(),
  target_ids: Joi.array().items(Joi.string().required()).min(1).required(),
  type: Joi.string().trim().min(1).required(),
  template_id: Joi.string().allow("", null).default(""),
  preset_key: Joi.string().allow("").default("royal_gold"),
  issue_date: Joi.date().default(Date.now),
  custom_data: Joi.object().unknown(true).default({}),
  body_text: Joi.string().allow("").default(""),
  remarks: Joi.string().allow("").default(""),
});

/* =========================
   1. PRINT TEMPLATES CRUD
========================= */

router.get("/print-templates", rbacMiddleware(staffRoles), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const query = { madrasa_id: madrasaFilter };

    if (req.query.category) query.category = req.query.category;
    if (req.query.target_type && req.query.target_type !== "all") {
      query.target_type = { $in: [req.query.target_type, "all"] };
    }
    if (req.query.status) query.status = req.query.status;

    const templates = await db
      .collection("print_templates")
      .find(query)
      .sort({ is_default: -1, updated_at: -1, created_at: -1 })
      .toArray();

    res.status(200).json({ success: true, data: templates });
  } catch (error) {
    console.error("Get Print Templates Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post(
  "/print-templates",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  validate(printTemplateSchema),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const madrasaOid = toObjectId(req.user.madrasa_id) || req.user.madrasa_id;
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const payload = { ...req.body };

      if (payload.is_default) {
        await db.collection("print_templates").updateMany(
          {
            madrasa_id: madrasaFilter,
            category: payload.category,
            target_type: payload.target_type,
          },
          { $set: { is_default: false, updated_at: Date.now() } }
        );
      }

      const doc = {
        ...payload,
        madrasa_id: madrasaOid,
        created_by: req.user._id || req.user.id || null,
        created_at: Date.now(),
        updated_at: Date.now(),
      };

      const result = await db.collection("print_templates").insertOne(doc);
      res.status(201).json({
        success: true,
        message: "টেমপ্লেট সফলভাবে সংরক্ষণ করা হয়েছে",
        data: { _id: result.insertedId, ...doc },
      });
    } catch (error) {
      console.error("Create Print Template Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.put(
  "/print-templates/:id",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  validate(printTemplateSchema),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const oid = toObjectId(req.params.id);
      if (!oid) {
        return res.status(400).json({ success: false, message: "Invalid template ID" });
      }
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const existing = await db.collection("print_templates").findOne({
        _id: oid,
        madrasa_id: madrasaFilter,
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Template not found" });
      }

      const payload = { ...req.body };
      if (payload.is_default) {
        await db.collection("print_templates").updateMany(
          {
            madrasa_id: madrasaFilter,
            category: payload.category,
            target_type: payload.target_type,
            _id: { $ne: oid },
          },
          { $set: { is_default: false, updated_at: Date.now() } }
        );
      }

      const updateFields = {
        ...payload,
        updated_at: Date.now(),
      };
      await db.collection("print_templates").updateOne(
        { _id: oid, madrasa_id: madrasaFilter },
        { $set: updateFields }
      );

      res.status(200).json({
        success: true,
        message: "টেমপ্লেট আপডেট সম্পন্ন হয়েছে",
        data: { ...existing, ...updateFields },
      });
    } catch (error) {
      console.error("Update Print Template Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.patch(
  "/print-templates/:id/default",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const oid = toObjectId(req.params.id);
      if (!oid) {
        return res.status(400).json({ success: false, message: "Invalid template ID" });
      }
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const existing = await db.collection("print_templates").findOne({
        _id: oid,
        madrasa_id: madrasaFilter,
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Template not found" });
      }

      await db.collection("print_templates").updateMany(
        {
          madrasa_id: madrasaFilter,
          category: existing.category,
          target_type: existing.target_type,
        },
        { $set: { is_default: false, updated_at: Date.now() } }
      );
      await db.collection("print_templates").updateOne(
        { _id: oid },
        { $set: { is_default: true, updated_at: Date.now() } }
      );

      res.status(200).json({ success: true, message: "ডিফল্ট টেমপ্লেট হিসেবে সেট করা হয়েছে" });
    } catch (error) {
      console.error("Set Default Template Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.delete(
  "/print-templates/:id",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const oid = toObjectId(req.params.id);
      if (!oid) {
        return res.status(400).json({ success: false, message: "Invalid template ID" });
      }
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const result = await db.collection("print_templates").deleteOne({
        _id: oid,
        madrasa_id: madrasaFilter,
      });
      if (result.deletedCount === 0) {
        return res.status(404).json({ success: false, message: "Template not found" });
      }
      res.status(200).json({ success: true, message: "টেমপ্লেট মুছে ফেলা হয়েছে" });
    } catch (error) {
      console.error("Delete Print Template Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

/* =========================
   2. STUDENT & STAFF CARD DATA
========================= */

const enrichStudents = async (db, madrasaFilter, students) => {
  if (!students.length) return [];

  const [classes, sections, parents] = await Promise.all([
    db.collection("classes").find({ madrasa_id: madrasaFilter }).toArray(),
    db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
    db
      .collection("parents")
      .find({
        _id: {
          $in: [...new Set(students.map((s) => toObjectId(s.guardian_id)).filter(Boolean))],
        },
      })
      .toArray(),
  ]);

  const classMap = new Map(classes.map((c) => [c._id.toString(), c.name]));
  const sectionMap = new Map(sections.map((sec) => [sec._id.toString(), sec.name]));
  const parentMap = new Map(parents.map((p) => [p._id.toString(), p]));

  return students.map((s) => {
    const guardian = s.guardian_id ? parentMap.get(String(s.guardian_id)) : null;
    const className = s.class_id ? classMap.get(String(s.class_id)) || "" : "";
    const sectionName = s.section_id ? sectionMap.get(String(s.section_id)) || "" : "";
    return {
      _id: s._id,
      id: s._id.toString(),
      student_id: s.student_id || s.roll_number || s._id.toString().slice(-6).toUpperCase(),
      admissionNo: s.student_id || s._id.toString().slice(-6).toUpperCase(),
      name: formatStudentName(s),
      firstName: s.firstName || "",
      lastName: s.lastName || "",
      roll_number: s.roll_number || "",
      class_id: s.class_id ? String(s.class_id) : "",
      section_id: s.section_id ? String(s.section_id) : "",
      class: className,
      section: sectionName,
      academicYear: s.academicYear || "",
      gender: s.gender || "",
      blood_group: s.bloodGroup || "",
      bloodGroup: s.bloodGroup || "",
      dob: s.dateOfBirth || null,
      dateOfBirth: s.dateOfBirth || null,
      admissionDate: s.admissionDate || null,
      photo: s.photo || "",
      fatherName: guardian?.fatherName || "",
      motherName: guardian?.motherName || "",
      parent_contact: guardian?.contact || "",
      phone: guardian?.contact || "",
      address: guardian?.address || "",
      residentialType: s.boarding?.residential_type || (s.boarding?.enrolled ? "Residential" : "Non-Residential"),
      status: s.admissionStatus || "Active",
    };
  });
};

router.get("/cards/students", rbacMiddleware(staffRoles), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const query = {
      madrasa_id: madrasaFilter,
      admissionStatus: { $ne: "Inactive" },
    };

    if (req.query.class_id && req.query.class_id !== "all") {
      query.class_id = buildIdFilter(req.query.class_id);
    }
    if (req.query.section_id && req.query.section_id !== "all") {
      query.section_id = buildIdFilter(req.query.section_id);
    }
    if (req.query.academicYear && req.query.academicYear !== "all") {
      query.academicYear = req.query.academicYear;
    }
    if (req.query.search) {
      const rx = { $regex: req.query.search.trim(), $options: "i" };
      query.$or = [
        { firstName: rx },
        { lastName: rx },
        { student_id: rx },
        { roll_number: rx },
      ];
    }

    const limit = Math.min(parseInt(req.query.limit, 10) || 500, 1000);
    const students = await db
      .collection("students")
      .find(query)
      .sort({ class_id: 1, roll_number: 1, firstName: 1 })
      .limit(limit)
      .toArray();

    const enhanced = await enrichStudents(db, madrasaFilter, students);
    res.status(200).json({ success: true, data: enhanced, total: enhanced.length });
  } catch (error) {
    console.error("Get Student ID Card Data Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get("/cards/staff", rbacMiddleware(staffRoles), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const query = {
      madrasa_id: madrasaFilter,
      status: { $nin: ["Inactive", "inactive"] },
    };

    if (req.query.role && req.query.role !== "all") {
      query.role = { $regex: `^${req.query.role.trim()}$`, $options: "i" };
    }
    if (req.query.department && req.query.department !== "all") {
      query.department = req.query.department;
    }
    if (req.query.designation && req.query.designation !== "all") {
      query.designation = req.query.designation;
    }
    if (req.query.search) {
      const rx = { $regex: req.query.search.trim(), $options: "i" };
      query.$or = [
        { name: rx },
        { employeeID: rx },
        { phone: rx },
        { designation: rx },
        { department: rx },
      ];
    }

    const staff = await db
      .collection("staff")
      .find(query)
      .sort({ created_at: -1, name: 1 })
      .toArray();

    const enhancedStaff = staff.map((s) => ({
      _id: s._id,
      id: s._id.toString(),
      employeeID: s.employeeID || s._id.toString().slice(-6).toUpperCase(),
      name: s.name || "Unnamed Staff",
      role: s.role || "staff",
      department: s.department || "প্রশাসন / একাডেমিক",
      designation: s.designation || s.role || "শিক্ষক",
      blood_group: s.bloodGroup || "",
      bloodGroup: s.bloodGroup || "",
      photo: s.photo || "",
      phone: s.phone || "",
      email: s.email || "",
      address: s.address || "",
      dob: s.dob || null,
      join_date: s.joinDate || null,
      joinDate: s.joinDate || null,
      qualification: s.qualification || "",
      totalExperience: s.totalExperience || "",
      gender: s.gender || "",
    }));

    res.status(200).json({ success: true, data: enhancedStaff, total: enhancedStaff.length });
  } catch (error) {
    console.error("Get Staff ID Card Data Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/* =========================
   3. ADMIT CARD & EXAM ROUTINE DATA
========================= */

router.get("/cards/admit-data", rbacMiddleware(staffRoles), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const { exam_id, class_id, section_id, search } = req.query;

    const studentQuery = {
      madrasa_id: madrasaFilter,
      admissionStatus: { $ne: "Inactive" },
    };
    if (class_id && class_id !== "all") {
      studentQuery.class_id = buildIdFilter(class_id);
    }
    if (section_id && section_id !== "all") {
      studentQuery.section_id = buildIdFilter(section_id);
    }
    if (search) {
      const rx = { $regex: search.trim(), $options: "i" };
      studentQuery.$or = [
        { firstName: rx },
        { lastName: rx },
        { student_id: rx },
        { roll_number: rx },
      ];
    }

    const scheduleQuery = { madrasa_id: madrasaFilter };
    if (exam_id) scheduleQuery.exam_id = buildIdFilter(exam_id);
    if (class_id && class_id !== "all") scheduleQuery.class_id = buildIdFilter(class_id);

    const [studentsRaw, examDoc, schedulesRaw, subjectsRaw] = await Promise.all([
      db
        .collection("students")
        .find(studentQuery)
        .sort({ class_id: 1, roll_number: 1, firstName: 1 })
        .limit(600)
        .toArray(),
      exam_id && toObjectId(exam_id)
        ? db.collection("exam_names").findOne({ _id: toObjectId(exam_id), madrasa_id: madrasaFilter })
        : Promise.resolve(null),
      exam_id
        ? db.collection("exam_schedules").find(scheduleQuery).sort({ exam_date: 1, start_time: 1 }).toArray()
        : Promise.resolve([]),
      db.collection("subjects").find({ madrasa_id: madrasaFilter }).toArray(),
    ]);

    const subjectMap = new Map(subjectsRaw.map((sub) => [sub._id.toString(), sub]));
    const schedules = schedulesRaw.map((sch) => {
      const sub = sch.subject_id ? subjectMap.get(String(sch.subject_id)) : null;
      return {
        ...sch,
        subjectName: sub?.name || "Subject",
        subjectCode: sub?.code || "",
      };
    });

    const students = await enrichStudents(db, madrasaFilter, studentsRaw);

    res.status(200).json({
      success: true,
      data: {
        exam: examDoc || null,
        students,
        schedules,
      },
    });
  } catch (error) {
    console.error("Get Admit Card Data Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/* =========================
   4. CERTIFICATES ISSUE & LEDGER
========================= */

const buildCertificateSnapshot = async (db, madrasaFilter, targetType, targetId) => {
  const tidOid = toObjectId(targetId);
  if (!tidOid) return null;

  if (targetType === "employee") {
    const emp = await db.collection("staff").findOne({ _id: tidOid, madrasa_id: madrasaFilter });
    if (!emp) return null;
    return {
      name: emp.name || "",
      employeeID: emp.employeeID || "",
      designation: emp.designation || emp.role || "",
      department: emp.department || "",
      joinDate: emp.joinDate || "",
      qualification: emp.qualification || "",
      phone: emp.phone || "",
      address: emp.address || "",
      photo: emp.photo || "",
    };
  }

  const student = await db.collection("students").findOne({ _id: tidOid, madrasa_id: madrasaFilter });
  if (!student) return null;

  const [classDoc, secDoc, parentDoc] = await Promise.all([
    student.class_id && toObjectId(student.class_id)
      ? db.collection("classes").findOne({ _id: toObjectId(student.class_id) })
      : Promise.resolve(null),
    student.section_id && toObjectId(student.section_id)
      ? db.collection("sections").findOne({ _id: toObjectId(student.section_id) })
      : Promise.resolve(null),
    student.guardian_id && toObjectId(student.guardian_id)
      ? db.collection("parents").findOne({ _id: toObjectId(student.guardian_id) })
      : Promise.resolve(null),
  ]);

  return {
    name: formatStudentName(student),
    roll_number: student.roll_number || "",
    admission_no: student.student_id || student._id.toString().slice(-6).toUpperCase(),
    class: classDoc?.name || "",
    section: secDoc?.name || "",
    academicYear: student.academicYear || "",
    father_name: parentDoc?.fatherName || "",
    mother_name: parentDoc?.motherName || "",
    guardian_contact: parentDoc?.contact || "",
    address: parentDoc?.address || "",
    dob: student.dateOfBirth || "",
    photo: student.photo || "",
  };
};

router.post(
  "/certificates",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  validate(certificateIssueSchema),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const madrasaOid = toObjectId(req.user.madrasa_id) || req.user.madrasa_id;
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);

      const targetType = req.body.target_type || (req.body.employee_id ? "employee" : "student");
      const targetId = req.body.target_id || req.body.student_id || req.body.employee_id;

      const snapshot = await buildCertificateSnapshot(db, madrasaFilter, targetType, targetId);
      if (!snapshot) {
        return res.status(404).json({
          success: false,
          message: targetType === "employee" ? "Employee not found" : "Student not found",
        });
      }

      const prefix = targetType === "employee" ? "EMP-CERT" : "STD-CERT";
      const certificateNo = await generateCertificateSerial(db, madrasaFilter, prefix);

      const certDoc = {
        madrasa_id: madrasaOid,
        target_type: targetType,
        target_id: targetId,
        student_id: targetType === "student" ? targetId : null,
        employee_id: targetType === "employee" ? targetId : null,
        type: req.body.type,
        template_id: req.body.template_id || "",
        preset_key: req.body.preset_key || "royal_gold",
        issue_date: req.body.issue_date ? new Date(req.body.issue_date) : new Date(),
        certificate_no: certificateNo,
        content_snapshot: snapshot,
        custom_data: req.body.custom_data || {},
        body_text: req.body.body_text || "",
        remarks: req.body.remarks || "",
        issued_by: req.user._id || req.user.id || null,
        created_at: Date.now(),
        updated_at: Date.now(),
      };

      const result = await db.collection("certificates").insertOne(certDoc);
      res.status(201).json({
        success: true,
        message: "সনদপত্র সফলভাবে ইস্যু করা হয়েছে",
        data: { _id: result.insertedId, ...certDoc },
      });
    } catch (error) {
      console.error("Issue Certificate Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.post(
  "/certificates/bulk",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  validate(bulkCertificateSchema),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const madrasaOid = toObjectId(req.user.madrasa_id) || req.user.madrasa_id;
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const { target_type, target_ids, type, template_id, preset_key, issue_date, custom_data, body_text, remarks } =
        req.body;

      const baseCount = await db.collection("certificates").countDocuments({ madrasa_id: madrasaFilter });
      const year = new Date().getFullYear();
      const prefix = target_type === "employee" ? "EMP-CERT" : "STD-CERT";

      const docs = [];
      let idx = 0;
      for (const tid of target_ids) {
        const snapshot = await buildCertificateSnapshot(db, madrasaFilter, target_type, tid);
        if (!snapshot) continue;
        idx += 1;
        const seq = String(baseCount + idx).padStart(4, "0");
        const rand = Math.floor(10 + Math.random() * 90);
        docs.push({
          madrasa_id: madrasaOid,
          target_type,
          target_id: tid,
          student_id: target_type === "student" ? tid : null,
          employee_id: target_type === "employee" ? tid : null,
          type,
          template_id: template_id || "",
          preset_key: preset_key || "royal_gold",
          issue_date: issue_date ? new Date(issue_date) : new Date(),
          certificate_no: `${prefix}-${year}-${seq}-${rand}`,
          content_snapshot: snapshot,
          custom_data: custom_data || {},
          body_text: body_text || "",
          remarks: remarks || "",
          issued_by: req.user._id || req.user.id || null,
          created_at: Date.now(),
          updated_at: Date.now(),
        });
      }

      if (!docs.length) {
        return res.status(404).json({ success: false, message: "No valid recipients found" });
      }

      const result = await db.collection("certificates").insertMany(docs);
      const inserted = docs.map((d, i) => ({
        _id: result.insertedIds[i],
        ...d,
      }));

      res.status(201).json({
        success: true,
        message: `${inserted.length}টি সনদপত্র ইস্যু ও সংরক্ষণ করা হয়েছে`,
        data: inserted,
      });
    } catch (error) {
      console.error("Bulk Issue Certificate Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.get("/certificates", rbacMiddleware(staffRoles), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const query = { madrasa_id: madrasaFilter };

    if (req.query.target_type && req.query.target_type !== "all") {
      query.target_type = req.query.target_type;
    }
    if (req.query.student_id) query.student_id = req.query.student_id;
    if (req.query.employee_id) query.employee_id = req.query.employee_id;
    if (req.query.type && req.query.type !== "all") query.type = req.query.type;
    if (req.query.search) {
      const rx = { $regex: req.query.search.trim(), $options: "i" };
      query.$or = [
        { certificate_no: rx },
        { "content_snapshot.name": rx },
        { "content_snapshot.roll_number": rx },
        { "content_snapshot.employeeID": rx },
        { type: rx },
      ];
    }

    const certs = await db
      .collection("certificates")
      .find(query)
      .sort({ created_at: -1, issue_date: -1 })
      .limit(300)
      .toArray();

    res.status(200).json({ success: true, data: certs });
  } catch (error) {
    console.error("Get Certificates Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.delete(
  "/certificates/:id",
  rbacMiddleware(["admin", "mohtamim", "talimat", "super_admin"]),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const oid = toObjectId(req.params.id);
      if (!oid) {
        return res.status(400).json({ success: false, message: "Invalid certificate ID" });
      }
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const result = await db.collection("certificates").deleteOne({
        _id: oid,
        madrasa_id: madrasaFilter,
      });
      if (result.deletedCount === 0) {
        return res.status(404).json({ success: false, message: "Certificate not found" });
      }
      res.status(200).json({ success: true, message: "সনদ রেকর্ড বাতিল করা হয়েছে" });
    } catch (error) {
      console.error("Delete Certificate Error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

module.exports = router;
