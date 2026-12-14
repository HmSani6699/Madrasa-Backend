const router = require("express").Router();
const root = process.cwd();
const Joi = require("joi");
const validate = require(`${root}/middleware/validate`);
const mongo = require(`${root}/services/mongo-crud`);
const mongoConnect = require(`${root}/services/mongo-connect`);
const { ObjectId } = require("mongodb");

// Helper to convert to ObjectId if valid hex string
const safeObjectId = (id) => {
    if (!id) return id;
    if (id instanceof ObjectId) return id;
    if (typeof id !== 'string') return id;
    return /^[0-9a-fA-F]{24}$/.test(id) ? new ObjectId(id) : id;
};

const VALID_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Saturdy"];

const DEFAULT_PERIOD_SLOTS = [
    { id: "p1", name: "১ম পিরিয়ড", startTime: "08:00", endTime: "08:45", isBreak: false },
    { id: "p2", name: "২য় পিরিয়ড", startTime: "08:45", endTime: "09:30", isBreak: false },
    { id: "p3", name: "৩য় পিরিয়ড", startTime: "09:30", endTime: "10:15", isBreak: false },
    { id: "b1", name: "বিরতি", startTime: "10:15", endTime: "10:30", isBreak: true },
    { id: "p4", name: "৪র্থ পিরিয়ড", startTime: "10:30", endTime: "11:15", isBreak: false },
    { id: "p5", name: "৫ম পিরিয়ড", startTime: "11:15", endTime: "12:00", isBreak: false },
    { id: "p6", name: "৬ষ্ঠ পিরিয়ড", startTime: "12:00", endTime: "12:45", isBreak: false },
];

const buildSectionFilter = (sectionId) => {
    if (sectionId) {
        return { $in: [String(sectionId), safeObjectId(sectionId)].filter(Boolean) };
    }
    return { $in: ["", null] };
};

// Joi Schema
const routineSchema = Joi.object({
    routine_id: Joi.string().allow(null, "").optional(),
    class_id: Joi.string().required(),
    section_id: Joi.string().allow(null, "").optional(),
    day: Joi.string().valid(...VALID_DAYS).required(),
    overwrite: Joi.boolean().optional(),
    periods: Joi.array().items(
        Joi.object({
            startTime: Joi.string().required(), // HH:mm
            endTime: Joi.string().required(),
            subject_id: Joi.string().required(),
            teacher_id: Joi.string().required(),
            roomNumber: Joi.string().allow("", null)
        })
    ).min(1).required()
});

const bulkRoutineSchema = Joi.object({
    class_id: Joi.string().required(),
    section_id: Joi.string().allow(null, "").optional(),
    overwrite: Joi.boolean().default(true),
    days: Joi.array().items(
        Joi.object({
            day: Joi.string().valid(...VALID_DAYS).required(),
            periods: Joi.array().items(
                Joi.object({
                    startTime: Joi.string().required(),
                    endTime: Joi.string().required(),
                    subject_id: Joi.string().required(),
                    teacher_id: Joi.string().required(),
                    roomNumber: Joi.string().allow("", null)
                })
            ).required()
        })
    ).min(1).required()
});

const periodsConfigSchema = Joi.object({
    class_id: Joi.string().required(),
    section_id: Joi.string().allow(null, "").optional(),
    slots: Joi.array().items(
        Joi.object({
            id: Joi.string().required(),
            name: Joi.string().trim().min(1).required(),
            startTime: Joi.string().required(),
            endTime: Joi.string().required(),
            isBreak: Joi.boolean().default(false),
            prevStartTime: Joi.string().allow("", null).optional(),
            prevEndTime: Joi.string().allow("", null).optional(),
        })
    ).min(1).required()
});

// Update method: Merge a period into the routine for a specific day/class/section
const createOrUpdateRoutine = async (req, res) => {
    const { db } = await mongoConnect();
    try {
        const { routine_id, class_id, section_id, day, periods, overwrite } = req.body;

        if (!class_id || !day || !periods || !periods.length) {
            return res.status(400).json({ success: false, message: "Missing required fields" });
        }

        const madrasaQuery = { $in: [req.user.madrasa_id, safeObjectId(req.user.madrasa_id)].filter(Boolean) };

        const query = routine_id ?
            { _id: safeObjectId(routine_id), madrasa_id: madrasaQuery } :
            {
                class_id: { $in: [class_id, safeObjectId(class_id)].filter(Boolean) },
                section_id: buildSectionFilter(section_id),
                day: { $in: [day, day === "Saturday" ? "Saturdy" : day] },
                madrasa_id: madrasaQuery
            };

        // Fetch existing routine
        const existing = await db.collection("class_routines").findOne(query);

        let updatedPeriods = existing && !overwrite ? [...existing.periods] : [];

        if (!overwrite) {
            for (let newPeriod of periods) {
                // Find if a period already exists at this time
                const index = updatedPeriods.findIndex(p => p.startTime === newPeriod.startTime);
                if (index > -1) {
                    updatedPeriods[index] = { ...updatedPeriods[index], ...newPeriod };
                } else {
                    updatedPeriods.push(newPeriod);
                }
            }
        } else {
            updatedPeriods = periods;
        }

        // Sort periods by start time
        updatedPeriods.sort((a, b) => a.startTime.localeCompare(b.startTime));

        const updateDocs = {
            class_id: String(class_id),
            section_id: section_id ? String(section_id) : "",
            day,
            periods: updatedPeriods,
            madrasa_id: String(req.user.madrasa_id),
            updated_at: Date.now()
        };

        let result;
        if (existing) {
            result = await db.collection("class_routines").updateOne(
                { _id: existing._id },
                { $set: updateDocs }
            );
        } else {
            result = await db.collection("class_routines").insertOne({
                ...updateDocs,
                created_at: Date.now()
            });
        }

        res.status(200).json({ success: true, message: "Routine updated successfully", data: result });
    } catch (error) {
        console.error("Error in createOrUpdateRoutine:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Bulk save multiple days for a class/section (used by Auto-Generate & multi-day assignment)
const bulkSaveRoutines = async (req, res) => {
    const { db } = await mongoConnect();
    try {
        const { class_id, section_id = "", days, overwrite = true } = req.body;
        const madrasaQuery = { $in: [req.user.madrasa_id, safeObjectId(req.user.madrasa_id)].filter(Boolean) };
        const classQuery = { $in: [class_id, safeObjectId(class_id)].filter(Boolean) };
        const sectionQuery = buildSectionFilter(section_id);

        for (const dayEntry of days) {
            const { day, periods } = dayEntry;
            const query = {
                class_id: classQuery,
                section_id: sectionQuery,
                day: { $in: [day, day === "Saturday" ? "Saturdy" : day] },
                madrasa_id: madrasaQuery
            };

            if (!periods || periods.length === 0) {
                if (overwrite) {
                    await db.collection("class_routines").deleteMany(query);
                }
                continue;
            }

            const sortedPeriods = [...periods].sort((a, b) => a.startTime.localeCompare(b.startTime));
            const existing = await db.collection("class_routines").findOne(query);

            let finalPeriods = sortedPeriods;
            if (!overwrite && existing) {
                const merged = [...(existing.periods || [])];
                for (const np of sortedPeriods) {
                    const idx = merged.findIndex(p => p.startTime === np.startTime);
                    if (idx > -1) merged[idx] = { ...merged[idx], ...np };
                    else merged.push(np);
                }
                merged.sort((a, b) => a.startTime.localeCompare(b.startTime));
                finalPeriods = merged;
            }

            const docPayload = {
                class_id: String(class_id),
                section_id: section_id ? String(section_id) : "",
                day,
                periods: finalPeriods,
                madrasa_id: String(req.user.madrasa_id),
                updated_at: Date.now()
            };

            if (existing) {
                await db.collection("class_routines").updateOne({ _id: existing._id }, { $set: docPayload });
            } else {
                await db.collection("class_routines").insertOne({ ...docPayload, created_at: Date.now() });
            }
        }

        res.status(200).json({ success: true, message: "Weekly routine saved successfully" });
    } catch (error) {
        console.error("Error in bulkSaveRoutines:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Clear entire routine for a class & section
const clearClassSectionRoutine = async (req, res) => {
    const { db } = await mongoConnect();
    try {
        const class_id = req.body?.class_id || req.query?.class_id;
        const section_id = req.body?.section_id ?? req.query?.section_id ?? "";

        if (!class_id) {
            return res.status(400).json({ success: false, message: "class_id is required" });
        }

        const madrasaQuery = { $in: [req.user.madrasa_id, safeObjectId(req.user.madrasa_id)].filter(Boolean) };
        const result = await db.collection("class_routines").deleteMany({
            madrasa_id: madrasaQuery,
            class_id: { $in: [class_id, safeObjectId(class_id)].filter(Boolean) },
            section_id: buildSectionFilter(section_id),
        });

        res.status(200).json({
            success: true,
            message: "Class routine cleared successfully",
            deletedCount: result.deletedCount || 0
        });
    } catch (error) {
        console.error("Error in clearClassSectionRoutine:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Get Period Slots Configuration for a Class & Section
const getPeriodsConfig = async (req, res) => {
    const { db } = await mongoConnect();
    try {
        const { class_id, section_id = "" } = req.query;
        if (!class_id) {
            return res.status(200).json({ success: true, data: DEFAULT_PERIOD_SLOTS, isDefault: true });
        }

        const madrasaQuery = { $in: [req.user.madrasa_id, safeObjectId(req.user.madrasa_id)].filter(Boolean) };
        const config = await db.collection("class_routine_periods").findOne({
            madrasa_id: madrasaQuery,
            class_id: { $in: [class_id, safeObjectId(class_id)].filter(Boolean) },
            section_id: buildSectionFilter(section_id),
        });

        if (config && Array.isArray(config.slots) && config.slots.length > 0) {
            return res.status(200).json({ success: true, data: config.slots, isDefault: false });
        }

        // If no saved period config yet, check if existing routines have custom times
        const existingRoutines = await db.collection("class_routines").find({
            madrasa_id: madrasaQuery,
            class_id: { $in: [class_id, safeObjectId(class_id)].filter(Boolean) },
            section_id: buildSectionFilter(section_id),
        }).toArray();

        const timePairsMap = new Map();
        existingRoutines.forEach((r) => {
            (r.periods || []).forEach((p) => {
                if (p.startTime && p.endTime) {
                    const key = `${p.startTime}|${p.endTime}`;
                    if (!timePairsMap.has(key)) {
                        timePairsMap.set(key, { startTime: p.startTime, endTime: p.endTime });
                    }
                }
            });
        });

        if (timePairsMap.size > 0) {
            const bnOrdinals = ["১ম", "২য়", "৩য়", "৪র্থ", "৫ম", "৬ষ্ঠ", "৭ম", "৮ম", "৯ম", "১০ম"];
            const sortedPairs = Array.from(timePairsMap.values()).sort((a, b) => a.startTime.localeCompare(b.startTime));
            const derivedSlots = sortedPairs.map((pair, idx) => ({
                id: `p_${idx + 1}`,
                name: `${bnOrdinals[idx] || `${idx + 1}ম`} পিরিয়ড`,
                startTime: pair.startTime,
                endTime: pair.endTime,
                isBreak: false
            }));
            return res.status(200).json({ success: true, data: derivedSlots, isDefault: false, derived: true });
        }

        res.status(200).json({ success: true, data: DEFAULT_PERIOD_SLOTS, isDefault: true });
    } catch (error) {
        console.error("Error in getPeriodsConfig:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Save Period Slots Configuration & sync renamed slot times into existing class_routines
const savePeriodsConfig = async (req, res) => {
    const { db } = await mongoConnect();
    try {
        const { class_id, section_id = "", slots } = req.body;
        const madrasaQuery = { $in: [req.user.madrasa_id, safeObjectId(req.user.madrasa_id)].filter(Boolean) };
        const classQuery = { $in: [class_id, safeObjectId(class_id)].filter(Boolean) };
        const sectionQuery = buildSectionFilter(section_id);

        const cleanSlots = slots.map(({ id, name, startTime, endTime, isBreak }) => ({
            id,
            name,
            startTime,
            endTime,
            isBreak: Boolean(isBreak)
        }));

        await db.collection("class_routine_periods").updateOne(
            {
                madrasa_id: madrasaQuery,
                class_id: classQuery,
                section_id: sectionQuery,
            },
            {
                $set: {
                    madrasa_id: String(req.user.madrasa_id),
                    class_id: String(class_id),
                    section_id: section_id ? String(section_id) : "",
                    slots: cleanSlots,
                    updated_at: Date.now(),
                },
                $setOnInsert: {
                    created_at: Date.now(),
                }
            },
            { upsert: true }
        );

        // Sync any time edits to existing routine periods so assigned cells stay aligned
        const renameMap = new Map();
        const breakTimes = new Set();
        slots.forEach((s) => {
            if (s.isBreak) {
                breakTimes.add(s.startTime);
                if (s.prevStartTime) breakTimes.add(s.prevStartTime);
            } else if (s.prevStartTime && (s.prevStartTime !== s.startTime || s.prevEndTime !== s.endTime)) {
                renameMap.set(s.prevStartTime, { startTime: s.startTime, endTime: s.endTime });
            }
        });

        if (renameMap.size > 0 || breakTimes.size > 0) {
            const routines = await db.collection("class_routines").find({
                madrasa_id: madrasaQuery,
                class_id: classQuery,
                section_id: sectionQuery,
            }).toArray();

            for (const routine of routines) {
                let changed = false;
                const nextPeriods = [];
                for (const p of (routine.periods || [])) {
                    const renamed = renameMap.get(p.startTime);
                    if (renamed) {
                        changed = true;
                        nextPeriods.push({ ...p, startTime: renamed.startTime, endTime: renamed.endTime });
                    } else if (breakTimes.has(p.startTime)) {
                        changed = true;
                    } else {
                        nextPeriods.push(p);
                    }
                }
                if (changed) {
                    if (nextPeriods.length === 0) {
                        await db.collection("class_routines").deleteOne({ _id: routine._id });
                    } else {
                        nextPeriods.sort((a, b) => a.startTime.localeCompare(b.startTime));
                        await db.collection("class_routines").updateOne(
                            { _id: routine._id },
                            { $set: { periods: nextPeriods, updated_at: Date.now() } }
                        );
                    }
                }
            }
        }

        res.status(200).json({ success: true, message: "Period configuration saved", data: cleanSlots });
    } catch (error) {
        console.error("Error in savePeriodsConfig:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Delete a specific period from a routine
const deletePeriod = async (req, res) => {
    const { db } = await mongoConnect();
    try {
        const { routine_id, class_id, section_id, day, startTime } = req.body;

        const madrasaQuery = { $in: [req.user.madrasa_id, safeObjectId(req.user.madrasa_id)].filter(Boolean) };

        const query = routine_id ?
            { _id: safeObjectId(routine_id), madrasa_id: madrasaQuery } :
            {
                class_id: { $in: [class_id, safeObjectId(class_id)].filter(Boolean) },
                section_id: buildSectionFilter(section_id),
                day: { $in: [day, day === "Saturday" ? "Saturdy" : day] },
                madrasa_id: madrasaQuery
            };
        const routine = await db.collection("class_routines").findOne(query);

        if (!routine) {
            return res.status(404).json({ success: false, message: "Routine not found" });
        }

        const newPeriods = routine.periods.filter(p => p.startTime !== startTime);

        if (newPeriods.length === 0) {
            // If no periods left, delete the entry
            await db.collection("class_routines").deleteOne({ _id: routine._id });
        } else {
            await db.collection("class_routines").updateOne({ _id: routine._id }, {
                $set: { periods: newPeriods, updated_at: Date.now() }
            });
        }

        res.status(200).json({ success: true, message: "Period deleted successfully" });
    } catch (error) {
        console.error("Error in deletePeriod:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Get all class routines
const getAllRoutines = async (req, res) => {
    const { db, client } = await mongoConnect();
    try {
        const { class_id, section_id, day, teacher_id, view } = req.query;

        // Build robust query
        const filters = {};

        // Madrasa ID filter (always required)
        const mId = req.user.madrasa_id;
        filters.madrasa_id = { $in: [mId, safeObjectId(mId)].filter(Boolean) };

        if (day) filters.day = day;

        if (class_id) {
            filters.class_id = { $in: [class_id, safeObjectId(class_id)].filter(Boolean) };
        }

        if (section_id === "none") {
            filters.section_id = { $in: ["", null] };
        } else if (section_id) {
            filters.section_id = { $in: [section_id, safeObjectId(section_id)].filter(Boolean) };
        }

        if (teacher_id) {
            const teacherIds = Array.isArray(teacher_id) ? teacher_id : [teacher_id];
            const combinedTeacherIds = [];
            teacherIds.forEach(id => {
                combinedTeacherIds.push(id.toString());
                const oId = safeObjectId(id);
                if (oId && oId.toString() !== id.toString()) combinedTeacherIds.push(oId);
                else if (oId) combinedTeacherIds.push(oId);
            });
            filters["periods.teacher_id"] = { $in: combinedTeacherIds };
        }

        let routines = await db.collection("class_routines").find(filters).toArray();

        // Population cache
        const cache = { subjects: {}, staff: {}, classes: {}, sections: {} };

        const populate = async (coll, id, cacheKey) => {
            if (!id) return null;
            const stringId = id.toString();
            if (cache[cacheKey][stringId]) return cache[cacheKey][stringId];

            // Try multiple ID formats for population
            const doc = await db.collection(coll).findOne({
                $or: [{ _id: id }, { _id: stringId }, { _id: safeObjectId(stringId) }].filter(Boolean)
            });

            let sanitized = doc;
            if (doc && coll === "staff") {
                sanitized = {
                    _id: doc._id,
                    name: doc.name || "",
                    designation: doc.designation || "Teacher",
                    role: doc.role || "Teacher",
                    image: doc.image || doc.photo || null,
                    photo: doc.photo || doc.image || null,
                };
            } else if (doc && coll === "subjects") {
                sanitized = {
                    _id: doc._id,
                    name: doc.name || "",
                    code: doc.code || "",
                };
            } else if (doc && coll === "classes") {
                sanitized = {
                    _id: doc._id,
                    name: doc.name || "",
                };
            } else if (doc && coll === "sections") {
                sanitized = {
                    _id: doc._id,
                    name: doc.name || "",
                };
            }

            if (sanitized) cache[cacheKey][stringId] = sanitized;
            return sanitized;
        };

        let resultData = [];

        if (view === "teacher") {
            const teacherIds = teacher_id ? (Array.isArray(teacher_id) ? teacher_id : [teacher_id]) : [];
            const stringTeacherIds = teacherIds.map(id => id.toString());

            for (let routine of routines) {
                const classDoc = await populate("classes", routine.class_id, "classes");
                const sectionDoc = await populate("sections", routine.section_id, "sections");

                for (let period of routine.periods) {
                    let pTeacherId = period.teacher_id;
                    // Safely handle nested ObjectIds if somehow populated deeply
                    if (pTeacherId && typeof pTeacherId === 'object' && pTeacherId._id) {
                        pTeacherId = pTeacherId._id;
                    }
                    const pTeacherIdStr = pTeacherId ? pTeacherId.toString() : null;

                    if (stringTeacherIds.length > 0 && !stringTeacherIds.includes(pTeacherIdStr)) continue;

                    const subjectDoc = await populate("subjects", period.subject_id, "subjects");
                    const teacherDoc = await populate("staff", period.teacher_id, "staff");

                    resultData.push({
                        ...period,
                        _id: routine._id,
                        day: routine.day,
                        classId: classDoc || { name: "N/A" },
                        sectionId: sectionDoc || { name: "N/A" },
                        subjectId: subjectDoc || { name: "N/A" },
                        teacherId: teacherDoc || { name: "N/A" },
                        roomNo: period.roomNumber || period.roomNo,
                        timeRange: `${period.startTime} - ${period.endTime}`
                    });
                }
            }
        } else {
            // Class-centric view
            for (let routine of routines) {
                routine.class = await populate("classes", routine.class_id, "classes");
                routine.section = await populate("sections", routine.section_id, "sections");

                for (let period of routine.periods) {
                    // Populate both for safety
                    period.subject = await populate("subjects", period.subject_id, "subjects");
                    period.teacher = await populate("staff", period.teacher_id, "staff");
                    period.subjectId = period.subject;
                    period.teacherId = period.teacher;
                }
            }
            resultData = routines;
        }

        res.status(200).json({ success: true, data: resultData });
    } catch (error) {
        console.error("Error in getAllRoutines:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// Delete routine
const deleteRoutine = async (req, res) => {
    const { db, client } = await mongoConnect();
    try {
        const result = await mongo.deleteData(db, "class_routines", {
            _id: req.params.id,
            madrasa_id: req.user.madrasa_id
        });

        if (!result) {
            return res.status(404).json({ success: false, message: "Routine not found" });
        }

        res.status(200).json({ success: true, message: "Routine deleted successfully" });
    } catch (error) {
        console.log(error);
        res.status(500).json({ success: false, message: error.message });
    } finally {
        // await // client.close();
    }
};

// Routes
router.get("/class-routines", getAllRoutines);
router.get("/class-routines/periods-config", getPeriodsConfig);
router.put("/class-routines/periods-config", validate(periodsConfigSchema), savePeriodsConfig);
router.post("/class-routines", validate(routineSchema), createOrUpdateRoutine);
router.post("/class-routines/bulk-save", validate(bulkRoutineSchema), bulkSaveRoutines);
router.delete("/class-routines/clear", clearClassSectionRoutine);
router.delete("/class-routines/period", deletePeriod);
router.delete("/class-routines/:id", deleteRoutine);

module.exports = router;
