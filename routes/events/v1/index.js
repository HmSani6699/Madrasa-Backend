const router = require("express").Router();
const root = process.cwd();
const Joi = require("joi");

const validate = require(`${root}/middleware/validate`);
const authMiddleware = require(`${root}/middleware/authenticate`);
const tenantMiddleware = require(`${root}/middleware/tenantMiddleware`);
const rbacMiddleware = require(`${root}/middleware/rbacMiddleware`);
const mongoConnect = require(`${root}/services/mongo-connect`);

const {
  VALID_KINDS,
  VALID_PRIORITIES,
  VALID_STATUSES,
  VALID_PANELS,
  toObjectId,
  getMadrasaFilter,
  getTodayDateStrBD,
  deriveAttendeesLabel,
  serializeEventNotice,
  getPanelNoticeFeed,
} = require("./helpers");

router.use(authMiddleware);
router.use(tenantMiddleware);

const ALL_MADRASA_ROLES = [
  "admin",
  "mohtamim",
  "teacher",
  "talimat",
  "accountant",
  "staff",
  "student",
  "guardian",
  "parent",
];

const MANAGER_ROLES = ["admin", "mohtamim", "talimat"];

const eventNoticeSchema = Joi.object({
  kind: Joi.string().valid(...VALID_KINDS).default("event"),
  title: Joi.string().trim().min(2).max(200).required(),
  description: Joi.string().trim().max(2000).allow("", null).default(""),
  date: Joi.string().trim().max(30).allow("", null).default(""),
  time: Joi.string().trim().max(20).allow("", null).default(""),
  location: Joi.string().trim().max(200).allow("", null).default(""),
  attendees: Joi.string().trim().max(200).allow("", null).default(""),
  target_panels: Joi.array()
    .items(Joi.string().valid(...VALID_PANELS))
    .min(1)
    .default(["all"]),
  priority: Joi.string().valid(...VALID_PRIORITIES).default("medium"),
  status: Joi.string().valid(...VALID_STATUSES).default("active"),
});

/**
 * GET /api/events/v1/feed
 * Shared feed for all panels under Admin (Dashboard widgets, Notice Boards, Navbar bell)
 */
router.get("/feed", rbacMiddleware(ALL_MADRASA_ROLES), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const includeCompleted = req.query.includeCompleted === "true";
    const kind = req.query.kind || "all";
    const limit = parseInt(req.query.limit, 10) || 30;

    const items = await getPanelNoticeFeed(db, {
      madrasaId: req.user.madrasa_id,
      role: req.user.role,
      includeCompleted,
      kind,
      limit,
    });

    res.status(200).json({ success: true, data: items });
  } catch (error) {
    console.error("Events feed error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * GET /api/events/v1
 * Admin/Mohtamim/Talimat list of all events & notices
 */
router.get("/", rbacMiddleware(MANAGER_ROLES), async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const query = { madrasa_id: madrasaFilter };

    if (req.query.kind && VALID_KINDS.includes(req.query.kind)) {
      query.kind = req.query.kind;
    }
    if (req.query.status && VALID_STATUSES.includes(req.query.status)) {
      query.status = req.query.status;
    }
    if (req.query.priority && VALID_PRIORITIES.includes(req.query.priority)) {
      query.priority = req.query.priority;
    }
    if (req.query.search && req.query.search.trim()) {
      const regex = { $regex: req.query.search.trim(), $options: "i" };
      query.$or = [
        { title: regex },
        { description: regex },
        { location: regex },
        { attendees: regex },
      ];
    }

    const docs = await db
      .collection("events_notices")
      .find(query)
      .sort({ created_at: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: docs.map(serializeEventNotice),
    });
  } catch (error) {
    console.error("Get events/notices error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * POST /api/events/v1
 * Create a new Event or Notice
 */
router.post(
  "/",
  rbacMiddleware(MANAGER_ROLES),
  validate(eventNoticeSchema),
  async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const madrasaOid = toObjectId(req.user.madrasa_id) || req.user.madrasa_id;
      const now = Date.now();
      const kind = req.body.kind || "event";
      const targetPanels =
        Array.isArray(req.body.target_panels) && req.body.target_panels.length > 0
          ? req.body.target_panels.includes("all")
            ? ["all"]
            : [...new Set(req.body.target_panels)]
          : ["all"];

      const doc = {
        madrasa_id: madrasaOid,
        kind,
        title: req.body.title.trim(),
        description: (req.body.description || "").trim(),
        date: (req.body.date || "").trim() || getTodayDateStrBD(),
        time: (req.body.time || "").trim(),
        location:
          (req.body.location || "").trim() ||
          (kind === "notice" ? "Madrasa Notice Board" : ""),
        target_panels: targetPanels,
        attendees: deriveAttendeesLabel(targetPanels, req.body.attendees),
        priority: req.body.priority || "medium",
        status: req.body.status || (kind === "notice" ? "active" : "planned"),
        created_by: toObjectId(req.user.userId) || req.user.userId,
        created_by_name: req.user.name || req.user.username || "Admin",
        created_at: now,
        updated_at: now,
      };

      const result = await db.collection("events_notices").insertOne(doc);

      res.status(201).json({
        success: true,
        message:
          kind === "notice"
            ? "Notice published successfully"
            : "Event created successfully",
        data: serializeEventNotice({ ...doc, _id: result.insertedId }),
      });
    } catch (error) {
      console.error("Create event/notice error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

/**
 * PUT /api/events/v1/:id
 * Update an Event or Notice
 */
router.put(
  "/:id",
  rbacMiddleware(MANAGER_ROLES),
  validate(eventNoticeSchema),
  async (req, res) => {
    try {
      const id = toObjectId(req.params.id);
      if (!id) {
        return res.status(400).json({ success: false, message: "Invalid ID" });
      }

      const { db } = await mongoConnect();
      const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
      const kind = req.body.kind || "event";
      const targetPanels =
        Array.isArray(req.body.target_panels) && req.body.target_panels.length > 0
          ? req.body.target_panels.includes("all")
            ? ["all"]
            : [...new Set(req.body.target_panels)]
          : ["all"];

      const updates = {
        kind,
        title: req.body.title.trim(),
        description: (req.body.description || "").trim(),
        date: (req.body.date || "").trim() || getTodayDateStrBD(),
        time: (req.body.time || "").trim(),
        location:
          (req.body.location || "").trim() ||
          (kind === "notice" ? "Madrasa Notice Board" : ""),
        target_panels: targetPanels,
        attendees: deriveAttendeesLabel(targetPanels, req.body.attendees),
        priority: req.body.priority || "medium",
        status: req.body.status || (kind === "notice" ? "active" : "planned"),
        updated_at: Date.now(),
      };

      const result = await db.collection("events_notices").findOneAndUpdate(
        { _id: id, madrasa_id: madrasaFilter },
        { $set: updates },
        { returnDocument: "after" }
      );

      const updatedDoc = result?.value || result;
      if (!updatedDoc || !updatedDoc._id) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      res.status(200).json({
        success: true,
        message:
          kind === "notice"
            ? "Notice updated successfully"
            : "Event updated successfully",
        data: serializeEventNotice(updatedDoc),
      });
    } catch (error) {
      console.error("Update event/notice error:", error);
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

/**
 * DELETE /api/events/v1/:id
 * Delete an Event or Notice
 */
router.delete("/:id", rbacMiddleware(MANAGER_ROLES), async (req, res) => {
  try {
    const id = toObjectId(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: "Invalid ID" });
    }

    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);
    const result = await db
      .collection("events_notices")
      .deleteOne({ _id: id, madrasa_id: madrasaFilter });

    if (!result.deletedCount) {
      return res.status(404).json({ success: false, message: "Record not found" });
    }

    res.status(200).json({
      success: true,
      message: "Deleted successfully",
    });
  } catch (error) {
    console.error("Delete event/notice error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
