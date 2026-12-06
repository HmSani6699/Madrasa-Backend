const { ObjectId } = require("mongodb");

const VALID_KINDS = ["event", "notice"];
const VALID_PRIORITIES = ["high", "medium", "low"];
const VALID_STATUSES = ["active", "planned", "completed"];
const VALID_PANELS = [
  "all",
  "teacher",
  "student",
  "guardian",
  "talimat",
  "accountant",
  "staff",
];

const PANEL_LABELS = {
  all: "All Panels",
  teacher: "Teachers",
  student: "Students",
  guardian: "Guardians",
  talimat: "Talimat",
  accountant: "Accountant",
  staff: "Staff",
};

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

const getTodayDateStrBD = () => {
  const now = new Date();
  const bd = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Dhaka" }));
  const y = bd.getFullYear();
  const m = String(bd.getMonth() + 1).padStart(2, "0");
  const d = String(bd.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const formatDisplayTime = (timeStr) => {
  if (!timeStr) return "";
  if (/am|pm/i.test(timeStr)) return timeStr;
  const [hoursStr, minutesStr] = String(timeStr).split(":");
  const hours = Number(hoursStr);
  const minutes = Number(minutesStr);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return timeStr;
  const suffix = hours >= 12 ? "PM" : "AM";
  const displayHour = hours % 12 || 12;
  return `${String(displayHour).padStart(2, "0")}:${String(minutes).padStart(2, "0")} ${suffix}`;
};

const deriveAttendeesLabel = (targetPanels = ["all"], customAttendees = "") => {
  if (customAttendees && customAttendees.trim()) return customAttendees.trim();
  if (!Array.isArray(targetPanels) || targetPanels.length === 0 || targetPanels.includes("all")) {
    return "All Panels";
  }
  return targetPanels.map((p) => PANEL_LABELS[p] || p).join(", ");
};

const buildSummary = (doc) => {
  const parts = [];
  if (doc.description && doc.description.trim()) {
    parts.push(doc.description.trim());
  }
  const meta = [];
  if (doc.time) meta.push(`সময়: ${formatDisplayTime(doc.time)}`);
  if (doc.location) meta.push(`স্থান: ${doc.location}`);
  if (meta.length > 0) {
    parts.push(meta.join(" • "));
  }
  return parts.join(" — ");
};

const serializeEventNotice = (doc) => {
  const kind = doc.kind === "notice" ? "notice" : "event";
  const targetPanels =
    Array.isArray(doc.target_panels) && doc.target_panels.length > 0
      ? doc.target_panels
      : ["all"];

  return {
    _id: doc._id.toString(),
    id: doc._id.toString(),
    kind,
    type: kind === "notice" ? "Notice" : "Event",
    title: doc.title || "",
    description: doc.description || "",
    summary: buildSummary(doc),
    date: doc.date || "",
    time: doc.time || "",
    location: doc.location || "",
    attendees: deriveAttendeesLabel(targetPanels, doc.attendees),
    target_panels: targetPanels,
    priority: doc.priority || "medium",
    status: doc.status || (kind === "notice" ? "active" : "planned"),
    created_by_name: doc.created_by_name || "",
    created_at: doc.created_at || null,
    updated_at: doc.updated_at || null,
  };
};

const getPanelNoticeFeed = async (
  db,
  { madrasaId, role, includeCompleted = false, kind = "all", limit = 25 }
) => {
  if (!madrasaId) return [];

  const madrasaFilter = getMadrasaFilter(madrasaId);
  const normalizedRole = role === "parent" ? "guardian" : role;
  const isAdminViewer = ["admin", "mohtamim", "super_admin"].includes(normalizedRole);

  const query = {
    madrasa_id: madrasaFilter,
  };

  if (!includeCompleted) {
    query.status = { $ne: "completed" };
  }

  if (kind === "event" || kind === "notice") {
    query.kind = kind;
  }

  if (!isAdminViewer && normalizedRole) {
    query.$or = [
      { target_panels: { $in: ["all", normalizedRole] } },
      { target_panels: { $exists: false } },
      { target_panels: { $size: 0 } },
    ];
  }

  const docs = await db
    .collection("events_notices")
    .find(query)
    .sort({ created_at: -1, date: 1 })
    .limit(Math.min(Math.max(Number(limit) || 25, 1), 100))
    .toArray();

  return docs.map(serializeEventNotice);
};

module.exports = {
  VALID_KINDS,
  VALID_PRIORITIES,
  VALID_STATUSES,
  VALID_PANELS,
  PANEL_LABELS,
  toObjectId,
  getMadrasaFilter,
  getTodayDateStrBD,
  deriveAttendeesLabel,
  serializeEventNotice,
  getPanelNoticeFeed,
};
