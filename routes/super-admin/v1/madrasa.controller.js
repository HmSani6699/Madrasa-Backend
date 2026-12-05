const root = process.cwd();
const mongoConnect = require(`${root}/services/mongo-connect`);
const authService = require(`${root}/services/auth.service`);
const {
  getNextMadrasaCode,
  ensureAllMadrasaCodes
} = require(`${root}/services/madrasaCode.service`);
const {
  findPlan,
  buildMadrasaSubscription,
  resolveMadrasaEntitlements,
  getMadrasaUsageCounts
} = require(`${root}/services/subscription.service`);
const { ObjectId } = require("mongodb");

const madrasaController = {
  createMadrasa: async (req, res) => {
    const {
      madrasaName,
      address,
      adminName,
      adminEmail,
      adminPassword,
      phone,
      planId,
      plan,
      billingCycle,
      price,
      addonPrice,
      addons,
      extraStudents,
      extraTeachers,
      extraStaff,
      studentLimit,
      nextBillingDate,
      statusMessage
    } = req.body;

    // Validation
    if (!madrasaName || !adminEmail || !adminPassword) {
      return res.status(400).json({
        success: false,
        message: "Madrasa Name, Admin Email, and Admin Password are required."
      });
    }

    const { db, client, isReplicaSet } = await mongoConnect();
    const session = isReplicaSet ? client.startSession() : null;

    try {
      if (session) session.startTransaction();

      // 1. Check if Admin Email already exists
      const queryOptions = session ? { session } : {};
      const existingUser = await db.collection("users").findOne({ email: adminEmail }, queryOptions);
      if (existingUser) {
        if (session) await session.abortTransaction();
        return res.status(400).json({ success: false, message: "User with this email already exists." });
      }

      // 2. Resolve dynamic plan & per-madrasa add-ons
      const planDoc = await findPlan(db, { planId, plan: plan || "basic" });
      const { planLabel, subscription } = buildMadrasaSubscription({
        planDoc,
        input: {
          planId,
          plan: plan || "basic",
          billingCycle,
          price,
          addonPrice,
          addons,
          extraStudents,
          extraTeachers,
          extraStaff,
          studentLimit,
          nextBillingDate,
          status: "active"
        }
      });

      // 3. Assign unique sequential madrasa code & create payload
      await ensureAllMadrasaCodes(db);
      const madrasaCode = await getNextMadrasaCode(db);

      const slug = madrasaName.toLowerCase().trim().replace(/ /g, "-").replace(/[^\w-]+/g, "");
      const madrasaPayload = {
        madrasa_code: madrasaCode,
        name: madrasaName,
        slug: slug,
        address: address || "",
        contact_email: adminEmail,
        status: "Active", // Active, Suspended, Blocked
        statusMessage: statusMessage || "",
        plan: planLabel,
        subscription,
        created_at: new Date(),
        updated_at: new Date()
      };

      const madrasaResult = await db.collection("madrasas").insertOne(madrasaPayload, queryOptions);
      const madrasaId = madrasaResult.insertedId;

      // 4. Create Admin User
      const hashedPassword = await authService.hashPassword(adminPassword);
      const userPayload = {
        username: adminName,
        email: adminEmail,
        phone: phone || "",
        password: hashedPassword,
        role: "admin",
        madrasa_id: madrasaId,
        created_at: new Date(),
        updated_at: new Date()
      };

      const userResult = await db.collection("users").insertOne(userPayload, queryOptions);

      if (session) await session.commitTransaction();

      res.status(201).json({
        success: true,
        message: "Madrasa and Admin created successfully.",
        data: {
          madrasaId: madrasaId,
          madrasa_code: madrasaCode,
          adminId: userResult.insertedId,
          madrasaName: madrasaName
        }
      });

    } catch (error) {
      console.error("Create Madrasa Error:", error);
      if (session) await session.abortTransaction();
      res.status(500).json({ success: false, message: "Internal server error." });
    } finally {
      if (session) session.endSession();
    }
  },

  getAllMadrasas: async (req, res) => {
    const { db } = await mongoConnect();
    try {
      await ensureAllMadrasaCodes(db);
      const madrasas = await db.collection("madrasas").find().toArray();

      // Enhance madrasas with dynamic statistics (students, teachers, staff, entitlements, and admin details)
      const enhancedMadrasas = await Promise.all(
        madrasas.map(async (m) => {
          const [usage, entitlements, adminUser] = await Promise.all([
            getMadrasaUsageCounts(db, m._id),
            resolveMadrasaEntitlements(db, m),
            db.collection("users").findOne({ madrasa_id: m._id, role: "admin" })
          ]);

          return {
            ...m,
            students: usage.students,
            teachers: usage.teachers,
            staff: usage.staff,
            location: m.address || "N/A",
            admin: adminUser ? adminUser.username : "N/A",
            email: adminUser ? adminUser.email : m.contact_email || "N/A",
            phone: adminUser ? adminUser.phone || "N/A" : "N/A",
            plan: entitlements.planName,
            subscription: {
              ...(m.subscription || {}),
              planId: entitlements.planId,
              plan: entitlements.planName,
              planSlug: entitlements.planSlug,
              billingCycle: entitlements.billingCycle,
              basePrice: entitlements.basePrice,
              addonPrice: entitlements.addonPrice,
              price: entitlements.price,
              baseLimits: entitlements.baseLimits,
              addons: entitlements.addons,
              studentLimit: entitlements.limits.students,
              teacherLimit: entitlements.limits.teachers,
              staffLimit: entitlements.limits.staff,
              nextBillingDate: entitlements.nextBillingDate,
              status: entitlements.status
            }
          };
        })
      );

      res.status(200).json({ success: true, data: enhancedMadrasas });
    } catch (error) {
      console.error("Get All Madrasas Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  updateMadrasa: async (req, res) => {
    const { id } = req.params;
    const {
      name,
      address,
      status,
      statusMessage,
      planId,
      plan,
      billingCycle,
      price,
      addonPrice,
      addons,
      extraStudents,
      extraTeachers,
      extraStaff,
      nextBillingDate,
      studentLimit
    } = req.body;
    const { db } = await mongoConnect();
    try {
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid Madrasa ID" });
      }
      const madrasaId = new ObjectId(id);
      const existingMadrasa = await db.collection("madrasas").findOne({ _id: madrasaId });

      if (!existingMadrasa) {
        return res.status(404).json({ success: false, message: "Madrasa not found" });
      }

      const updateData = {
        updated_at: new Date()
      };

      if (name) updateData.name = name;
      if (address !== undefined) updateData.address = address;
      if (statusMessage !== undefined) updateData.statusMessage = statusMessage;

      if (status) {
        const formattedStatus = status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
        updateData.status = formattedStatus;
        updateData["subscription.status"] = status.toLowerCase();
      }

      const hasSubscriptionChange =
        planId !== undefined ||
        plan !== undefined ||
        billingCycle !== undefined ||
        price !== undefined ||
        addonPrice !== undefined ||
        addons !== undefined ||
        extraStudents !== undefined ||
        extraTeachers !== undefined ||
        extraStaff !== undefined ||
        studentLimit !== undefined;

      if (hasSubscriptionChange) {
        const currentSub = existingMadrasa.subscription || {};
        const lookupPlanId = planId !== undefined ? planId : currentSub.planId;
        const lookupPlanName = plan !== undefined ? plan : currentSub.plan || existingMadrasa.plan;
        const planDoc = await findPlan(db, { planId: lookupPlanId, plan: lookupPlanName });

        const { planLabel, subscription } = buildMadrasaSubscription({
          planDoc,
          existingSub: currentSub,
          input: {
            planId: lookupPlanId,
            plan: lookupPlanName,
            billingCycle,
            price,
            addonPrice,
            addons,
            extraStudents,
            extraTeachers,
            extraStaff,
            studentLimit,
            nextBillingDate,
            status: status ? status.toLowerCase() : currentSub.status
          }
        });

        updateData.plan = planLabel;
        updateData.subscription = subscription;
      } else if (nextBillingDate) {
        updateData["subscription.nextBillingDate"] = new Date(nextBillingDate);
      }

      const result = await db.collection("madrasas").findOneAndUpdate(
        { _id: madrasaId },
        { $set: updateData },
        { returnDocument: "after", returnOriginal: false }
      );

      const updatedDoc = result.value || result;

      res.status(200).json({ success: true, message: "Madrasa updated successfully", data: updatedDoc });
    } catch (error) {
      console.error("Update Madrasa Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  deleteMadrasa: async (req, res) => {
    const { id } = req.params;
    const { db, client, isReplicaSet } = await mongoConnect();
    const session = isReplicaSet ? client.startSession() : null;
    try {
      if (session) session.startTransaction();
      const queryOptions = session ? { session } : {};

      const madrasaId = new ObjectId(id);

      // 1. Delete the Madrasa
      const madrasaResult = await db.collection("madrasas").deleteOne({ _id: madrasaId }, queryOptions);
      if (madrasaResult.deletedCount === 0) {
        if (session) await session.abortTransaction();
        return res.status(404).json({ success: false, message: "Madrasa not found" });
      }

      // 2. Delete all Users associated with this Madrasa
      await db.collection("users").deleteMany({ madrasa_id: madrasaId }, queryOptions);

      if (session) await session.commitTransaction();
      res.status(200).json({ success: true, message: "Madrasa and associated users deleted successfully" });
    } catch (error) {
      console.error("Delete Madrasa Error:", error);
      if (session) await session.abortTransaction();
      res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
      if (session) session.endSession();
    }
  }
};

module.exports = madrasaController;
