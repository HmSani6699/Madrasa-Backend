const root = process.cwd();
const mongoConnect = require(`${root}/services/mongo-connect`);
const authService = require(`${root}/services/auth.service`);
const { ObjectId } = require("mongodb");

const DEFAULT_SYSTEM_SETTINGS = {
  key: "global",
  siteName: "মাদ্রাসা সেবা (Madrasa Sheba)",
  supportEmail: "support@madrasasheba.com",
  supportPhone: "+8801700000000",
  maintenanceMode: false,
  registrationOpen: true,
  defaultTrialDays: 14,
  updated_at: new Date()
};

const formatSafeProfile = (user) => ({
  _id: user._id,
  name: user.name || user.username || "",
  username: user.username || "",
  email: user.email || "",
  phone: user.phone || "",
  avatar: user.avatar || user.photo || "",
  signature: user.signature || "",
  role: authService.normalizeRole(user.role),
  created_at: user.created_at || null,
  updated_at: user.updated_at || null
});

const resolveUserObjectId = (req, res) => {
  const rawId = req.user?.userId;
  if (!rawId || !ObjectId.isValid(rawId)) {
    res.status(401).json({ success: false, message: "Invalid user session" });
    return null;
  }
  return new ObjectId(rawId);
};

const settingsController = {
  getSettings: async (req, res) => {
    try {
      const userId = resolveUserObjectId(req, res);
      if (!userId) return;

      const { db } = await mongoConnect();

      const user = await db.collection("users").findOne({ _id: userId });
      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      let systemSettings = await db.collection("system_settings").findOne({ key: "global" });
      if (!systemSettings) {
        systemSettings = { ...DEFAULT_SYSTEM_SETTINGS, updated_at: new Date() };
        await db.collection("system_settings").insertOne(systemSettings);
      }

      return res.status(200).json({
        success: true,
        data: {
          profile: formatSafeProfile(user),
          system: {
            siteName: systemSettings.siteName || DEFAULT_SYSTEM_SETTINGS.siteName,
            supportEmail: systemSettings.supportEmail || DEFAULT_SYSTEM_SETTINGS.supportEmail,
            supportPhone: systemSettings.supportPhone || DEFAULT_SYSTEM_SETTINGS.supportPhone,
            maintenanceMode: Boolean(systemSettings.maintenanceMode),
            registrationOpen: systemSettings.registrationOpen !== false,
            defaultTrialDays: Number(systemSettings.defaultTrialDays ?? 14),
            updated_at: systemSettings.updated_at || null
          }
        }
      });
    } catch (error) {
      console.error("Get SuperAdmin Settings Error:", error);
      return res.status(500).json({ success: false, message: "Failed to load settings" });
    }
  },

  updateProfile: async (req, res) => {
    try {
      const { name, username, phone, avatar, signature } = req.body;
      const trimmedName = String(name || "").trim();
      const trimmedUsername = String(username || "").trim();
      const trimmedPhone = String(phone || "").trim();

      if (!trimmedName) {
        return res.status(400).json({ success: false, message: "নাম আবশ্যক।" });
      }

      const userId = resolveUserObjectId(req, res);
      if (!userId) return;

      const { db } = await mongoConnect();

      if (trimmedUsername) {
        const duplicate = await db.collection("users").findOne({
          username: trimmedUsername,
          _id: { $ne: userId }
        });
        if (duplicate) {
          return res.status(400).json({ success: false, message: "এই ইউজারনেমটি ইতোমধ্যে ব্যবহৃত হয়েছে।" });
        }
      }

      const updateFields = {
        name: trimmedName,
        phone: trimmedPhone,
        updated_at: new Date()
      };

      if (trimmedUsername) {
        updateFields.username = trimmedUsername;
      }

      if (avatar !== undefined) {
        const cleanAvatar = typeof avatar === "string" ? avatar.trim() : "";
        updateFields.avatar = cleanAvatar;
        updateFields.photo = cleanAvatar;
      }

      if (signature !== undefined) {
        updateFields.signature = typeof signature === "string" ? signature.trim() : "";
      }

      const result = await db.collection("users").updateOne(
        { _id: userId },
        { $set: updateFields }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      const updatedUser = await db.collection("users").findOne({ _id: userId });

      return res.status(200).json({
        success: true,
        message: "প্রোফাইল তথ্য সফলভাবে আপডেট হয়েছে।",
        data: formatSafeProfile(updatedUser)
      });
    } catch (error) {
      console.error("Update SuperAdmin Profile Error:", error);
      return res.status(500).json({ success: false, message: "Failed to update profile" });
    }
  },

  changePassword: async (req, res) => {
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body;

      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          message: "বর্তমান পাসওয়ার্ড ও নতুন পাসওয়ার্ড দিন।"
        });
      }

      if (String(newPassword).length < 6) {
        return res.status(400).json({
          success: false,
          message: "নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।"
        });
      }

      if (confirmPassword !== undefined && newPassword !== confirmPassword) {
        return res.status(400).json({
          success: false,
          message: "নতুন পাসওয়ার্ড ও কনফার্ম পাসওয়ার্ড মেলেনি।"
        });
      }

      const userId = resolveUserObjectId(req, res);
      if (!userId) return;

      const { db } = await mongoConnect();
      const user = await db.collection("users").findOne({ _id: userId });

      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      const isMatch = await authService.comparePassword(currentPassword, user.password);
      if (!isMatch) {
        return res.status(400).json({
          success: false,
          message: "বর্তমান পাসওয়ার্ডটি সঠিক নয়।"
        });
      }

      const hashedPassword = await authService.hashPassword(newPassword);
      await db.collection("users").updateOne(
        { _id: userId },
        { $set: { password: hashedPassword, updated_at: new Date() } }
      );

      return res.status(200).json({
        success: true,
        message: "পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে।"
      });
    } catch (error) {
      console.error("Change SuperAdmin Password Error:", error);
      return res.status(500).json({ success: false, message: "Failed to change password" });
    }
  },

  updateSystemSettings: async (req, res) => {
    try {
      const {
        siteName,
        supportEmail,
        supportPhone,
        maintenanceMode,
        registrationOpen,
        defaultTrialDays
      } = req.body;

      const trimmedSiteName = String(siteName || "").trim();
      if (!trimmedSiteName) {
        return res.status(400).json({ success: false, message: "সাইটের নাম আবশ্যক।" });
      }

      const trialDays = Math.max(0, Math.min(365, Number(defaultTrialDays ?? 14) || 0));

      const updateFields = {
        key: "global",
        siteName: trimmedSiteName,
        supportEmail: String(supportEmail || "").trim(),
        supportPhone: String(supportPhone || "").trim(),
        maintenanceMode: Boolean(maintenanceMode),
        registrationOpen: Boolean(registrationOpen),
        defaultTrialDays: trialDays,
        updated_at: new Date()
      };

      const { db } = await mongoConnect();
      await db.collection("system_settings").updateOne(
        { key: "global" },
        { $set: updateFields },
        { upsert: true }
      );

      return res.status(200).json({
        success: true,
        message: "সিস্টেম সেটিংস সফলভাবে সংরক্ষণ করা হয়েছে।",
        data: updateFields
      });
    } catch (error) {
      console.error("Update System Settings Error:", error);
      return res.status(500).json({ success: false, message: "Failed to update system settings" });
    }
  }
};

module.exports = settingsController;
