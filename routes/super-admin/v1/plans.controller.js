const root = process.cwd();
const mongoConnect = require(`${root}/services/mongo-connect`);
const {
  normalizeLimit,
  normalizePlanSlug,
  normalizePlanDocument
} = require(`${root}/services/subscription.service`);
const { ObjectId } = require("mongodb");

const seedPlans = async (db) => {
  const defaultPlans = [
    {
      name: "বেসিক",
      slug: "basic",
      priceMonthly: 950,
      priceYearly: 9462,
      studentLimit: 100,
      teacherLimit: 5,
      staffLimit: 3,
      description: "ছোট প্রতিষ্ঠানের জন্য",
      features: ["১০০ ছাত্র", "৫ শিক্ষক", "৩ স্টাফ", "বেসিক রিপোর্ট", "ইমেইল সাপোর্ট"],
      icon: "Rocket",
      isPopular: false,
      badgeText: "সবচেয়ে জনপ্রিয়",
      isActive: true,
      order: 1,
      created_at: new Date(),
      updated_at: new Date()
    },
    {
      name: "স্ট্যান্ডার্ড",
      slug: "standard",
      priceMonthly: 1450,
      priceYearly: 14442,
      studentLimit: 200,
      teacherLimit: 12,
      staffLimit: 6,
      description: "মাঝারি প্রতিষ্ঠানের জন্য",
      features: ["২০০ ছাত্র", "১২ শিক্ষক", "৬ স্টাফ", "এসএমএস ২,০০০", "এডভান্সড রিপোর্ট"],
      icon: "Sparkles",
      isPopular: true,
      badgeText: "সবচেয়ে জনপ্রিয়",
      isActive: true,
      order: 2,
      created_at: new Date(),
      updated_at: new Date()
    },
    {
      name: "প্রিমিয়াম",
      slug: "premium",
      priceMonthly: 2450,
      priceYearly: 24402,
      studentLimit: 500,
      teacherLimit: 30,
      staffLimit: 15,
      description: "বড় প্রতিষ্ঠানের জন্য",
      features: ["৫০০ ছাত্র", "৩০ শিক্ষক", "১৫ স্টাফ", "এসএমএস ১০,০০০", "কাস্টম ডোমেইন", "ডেডিকেটেড সাপোর্ট"],
      icon: "Crown",
      isPopular: false,
      badgeText: "সবচেয়ে জনপ্রিয়",
      isActive: true,
      order: 3,
      created_at: new Date(),
      updated_at: new Date()
    }
  ];
  await db.collection("plans").insertMany(defaultPlans);
};

const plansController = {
  // Public: Get active plans for Home & Packages pages
  getPublicPlans: async (req, res) => {
    try {
      const { db } = await mongoConnect();
      const count = await db.collection("plans").countDocuments();
      if (count === 0) {
        await seedPlans(db);
      }
      const plans = await db
        .collection("plans")
        .find({ isActive: { $ne: false } })
        .sort({ order: 1, created_at: 1 })
        .toArray();
      res.status(200).json({ success: true, data: plans.map(normalizePlanDocument) });
    } catch (error) {
      console.error("Get Public Plans Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  getAllPlans: async (req, res) => {
    const { db } = await mongoConnect();
    try {
      const count = await db.collection("plans").countDocuments();
      if (count === 0) {
        await seedPlans(db);
      }
      const plans = await db
        .collection("plans")
        .find()
        .sort({ order: 1, created_at: 1 })
        .toArray();
      res.status(200).json({ success: true, data: plans.map(normalizePlanDocument) });
    } catch (error) {
      console.error("Get All Plans Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  getPlanById: async (req, res) => {
    const { id } = req.params;
    const { db } = await mongoConnect();
    try {
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid Plan ID format" });
      }
      const plan = await db.collection("plans").findOne({ _id: new ObjectId(id) });
      if (!plan) {
        return res.status(404).json({ success: false, message: "Plan not found" });
      }
      res.status(200).json({ success: true, data: normalizePlanDocument(plan) });
    } catch (error) {
      console.error("Get Plan By ID Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  createPlan: async (req, res) => {
    const {
      name,
      slug,
      priceMonthly,
      priceYearly,
      studentLimit,
      teacherLimit,
      staffLimit,
      description,
      features,
      icon,
      isPopular,
      badgeText,
      isActive,
      order
    } = req.body;

    if (!name || priceMonthly === undefined || priceYearly === undefined || studentLimit === undefined) {
      return res.status(400).json({
        success: false,
        message: "Name, priceMonthly, priceYearly, and studentLimit are required."
      });
    }

    const { db } = await mongoConnect();
    try {
      const newPlan = {
        name: name.trim(),
        slug: normalizePlanSlug(name, slug),
        priceMonthly: Number(priceMonthly),
        priceYearly: Number(priceYearly),
        studentLimit: normalizeLimit(studentLimit, 100),
        teacherLimit: normalizeLimit(teacherLimit, 10),
        staffLimit: normalizeLimit(staffLimit, 5),
        description: description || "",
        features: Array.isArray(features) ? features : [],
        icon: icon || "Rocket",
        isPopular: Boolean(isPopular),
        badgeText: (badgeText && String(badgeText).trim()) || "সবচেয়ে জনপ্রিয়",
        isActive: isActive !== undefined ? Boolean(isActive) : true,
        order: order !== undefined && order !== "" ? Number(order) : 0,
        created_at: new Date(),
        updated_at: new Date()
      };

      const result = await db.collection("plans").insertOne(newPlan);
      res.status(201).json({
        success: true,
        message: "Plan created successfully",
        data: normalizePlanDocument({ ...newPlan, _id: result.insertedId })
      });
    } catch (error) {
      console.error("Create Plan Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  updatePlan: async (req, res) => {
    const { id } = req.params;
    const {
      name,
      slug,
      priceMonthly,
      priceYearly,
      studentLimit,
      teacherLimit,
      staffLimit,
      description,
      features,
      icon,
      isPopular,
      badgeText,
      isActive,
      order
    } = req.body;
    const { db } = await mongoConnect();
    try {
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid Plan ID format" });
      }

      const updateData = {
        updated_at: new Date()
      };

      if (name) {
        updateData.name = name.trim();
        if (slug === undefined) {
          updateData.slug = normalizePlanSlug(name);
        }
      }
      if (slug !== undefined) updateData.slug = normalizePlanSlug(name || "", slug);
      if (priceMonthly !== undefined) updateData.priceMonthly = Number(priceMonthly);
      if (priceYearly !== undefined) updateData.priceYearly = Number(priceYearly);
      if (studentLimit !== undefined) updateData.studentLimit = normalizeLimit(studentLimit, 100);
      if (teacherLimit !== undefined) updateData.teacherLimit = normalizeLimit(teacherLimit, 10);
      if (staffLimit !== undefined) updateData.staffLimit = normalizeLimit(staffLimit, 5);
      if (description !== undefined) updateData.description = description;
      if (features !== undefined) updateData.features = Array.isArray(features) ? features : [];
      if (icon !== undefined) updateData.icon = icon || "Rocket";
      if (isPopular !== undefined) updateData.isPopular = Boolean(isPopular);
      if (badgeText !== undefined) updateData.badgeText = String(badgeText).trim() || "সবচেয়ে জনপ্রিয়";
      if (isActive !== undefined) updateData.isActive = Boolean(isActive);
      if (order !== undefined && order !== "") updateData.order = Number(order);

      const result = await db.collection("plans").findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: updateData },
        { returnDocument: "after", returnOriginal: false }
      );

      const updatedDoc = result.value || result;
      if (!updatedDoc) {
        return res.status(404).json({ success: false, message: "Plan not found" });
      }

      res.status(200).json({
        success: true,
        message: "Plan updated successfully",
        data: normalizePlanDocument(updatedDoc)
      });
    } catch (error) {
      console.error("Update Plan Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  togglePlanStatus: async (req, res) => {
    const { id } = req.params;
    const { isActive } = req.body;
    const { db } = await mongoConnect();
    try {
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid Plan ID format" });
      }

      const existing = await db.collection("plans").findOne({ _id: new ObjectId(id) });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Plan not found" });
      }

      const nextActive = isActive !== undefined ? Boolean(isActive) : existing.isActive === false;
      const result = await db.collection("plans").findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: { isActive: nextActive, updated_at: new Date() } },
        { returnDocument: "after", returnOriginal: false }
      );

      const updatedDoc = result.value || result;
      res.status(200).json({
        success: true,
        message: nextActive ? "Plan is now visible on Home page" : "Plan hidden from Home page",
        data: updatedDoc
      });
    } catch (error) {
      console.error("Toggle Plan Status Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  deletePlan: async (req, res) => {
    const { id } = req.params;
    const { db } = await mongoConnect();
    try {
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid Plan ID format" });
      }
      const result = await db.collection("plans").deleteOne({ _id: new ObjectId(id) });
      if (result.deletedCount === 0) {
        return res.status(404).json({ success: false, message: "Plan not found" });
      }
      res.status(200).json({ success: true, message: "Plan deleted successfully" });
    } catch (error) {
      console.error("Delete Plan Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  }
};

module.exports = plansController;
