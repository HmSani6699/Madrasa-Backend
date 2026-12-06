const root = process.cwd();
const mongoConnect = require(`${root}/services/mongo-connect`);
const authService = require(`${root}/services/auth.service`);
const { ensureSingleMadrasaCode } = require(`${root}/services/madrasaCode.service`);
const { resolveMadrasaEntitlements } = require(`${root}/services/subscription.service`);
const { ObjectId } = require("mongodb");

const toObjectId = (id) => {
  if (!id) return null;
  if (id instanceof ObjectId) return id;
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
};

const buildAuthSessionPayload = async (db, user) => {
  const role = authService.normalizeRole(user.role);
  const madrasaObjectId = toObjectId(user.madrasa_id);

  let madrasa = null;
  let sharedPortalSettings = null;
  if (madrasaObjectId) {
    [madrasa, sharedPortalSettings] = await Promise.all([
      db.collection("madrasas").findOne({ _id: madrasaObjectId }),
      db.collection("portal_settings").findOne(
        { madrasa_id: { $in: [madrasaObjectId, madrasaObjectId.toString()] } },
        { projection: { "profile.adminName": 1, "profile.adminPhoto": 1, "profile.adminSignature": 1, "profile.designation": 1 } }
      )
    ]);
    if (madrasa && !madrasa.madrasa_code) {
      madrasa = await ensureSingleMadrasaCode(db, madrasa);
    }
    if (madrasa) {
      const entitlements = await resolveMadrasaEntitlements(db, madrasa);
      madrasa = {
        ...madrasa,
        adminSignature: sharedPortalSettings?.profile?.adminSignature || "",
        adminName: sharedPortalSettings?.profile?.adminName || "",
        adminDesignation: sharedPortalSettings?.profile?.designation || "",
        plan: entitlements.planName,
        subscription: {
          ...(madrasa.subscription || {}),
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
    }
  }

  const userPayload = {
    _id: user._id,
    username: user.username,
    name: user.name || user.username || "",
    email: user.email || "",
    phone: user.phone || "",
    avatar: user.avatar || user.photo || "",
    photo: user.photo || user.avatar || "",
    signature: user.signature || "",
    role,
    madrasa_id: user.madrasa_id,
    madrasa_slug: madrasa ? madrasa.slug : "",
    madrasa_code: madrasa ? (madrasa.madrasa_code || "") : ""
  };

  let guardianChildren;

  if (role === "guardian") {
    const refObjectId = toObjectId(user.reference_id);
    let parent = null;

    if (refObjectId) {
      parent = await db.collection("parents").findOne({ _id: refObjectId });
    }
    if (!parent) {
      parent = await db.collection("parents").findOne({ userId: user._id });
    }
    if (!parent && user.username) {
      const contactQuery = { contact: user.username };
      if (madrasaObjectId) contactQuery.madrasa_id = madrasaObjectId;
      parent = await db.collection("parents").findOne(contactQuery);
    }

    if (parent) {
      userPayload.id = parent._id.toString();
      userPayload.guardian_id = parent._id;
      userPayload.name = parent.fatherName || parent.motherName || user.username;
      userPayload.fatherName = parent.fatherName || "";
      userPayload.motherName = parent.motherName || "";
      userPayload.fatherOccupation = parent.fatherOccupation || "";
      userPayload.motherOccupation = parent.motherOccupation || "";
      userPayload.phone = parent.contact || user.username;
      userPayload.contact = parent.contact || user.username;
      userPayload.motherContact = parent.motherContact || "";
      userPayload.emergencyContact = parent.emergencyContact || "";
      userPayload.email = parent.email || user.email || "";
      userPayload.address = parent.address || "";
      userPayload.occupation = parent.fatherOccupation || parent.motherOccupation || "";
      const guardianPhoto = parent.fatherPhoto || parent.motherPhoto || user.avatar || user.photo || "";
      userPayload.photo = guardianPhoto;
      userPayload.avatar = guardianPhoto;
      userPayload.fatherPhoto = parent.fatherPhoto || "";
      userPayload.motherPhoto = parent.motherPhoto || "";
      userPayload.guardianNID = parent.guardianNID || "";
      userPayload.signature = parent.signature || user.signature || "";
      userPayload.status = parent.status || "active";
      userPayload.created_at = parent.created_at || user.created_at || null;

      const students = await db.collection("students").find({
        guardian_id: { $in: [parent._id, parent._id.toString()] }
      }).toArray();

      const classIds = [...new Set(students.map((s) => toObjectId(s.class_id)).filter(Boolean))];
      const sectionIds = [...new Set(students.map((s) => toObjectId(s.section_id)).filter(Boolean))];

      const [classes, sections] = await Promise.all([
        classIds.length ? db.collection("classes").find({ _id: { $in: classIds } }).toArray() : [],
        sectionIds.length ? db.collection("sections").find({ _id: { $in: sectionIds } }).toArray() : []
      ]);

      const classMap = Object.fromEntries(classes.map((c) => [c._id.toString(), c.name]));
      const sectionMap = Object.fromEntries(sections.map((s) => [s._id.toString(), s.name]));

      guardianChildren = students.map((st) => {
        const fullName = [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || st.name || "Student";
        const initials = fullName
          .split(/\s+/)
          .filter(Boolean)
          .map((part) => part[0])
          .join("")
          .slice(0, 2)
          .toUpperCase();

        return {
          id: st._id.toString(),
          _id: st._id,
          name: fullName,
          firstName: st.firstName || "",
          lastName: st.lastName || "",
          initials: initials || "ST",
          class: classMap[String(st.class_id)] || "",
          class_id: st.class_id || null,
          section: sectionMap[String(st.section_id)] || "",
          section_id: st.section_id || null,
          roll: st.roll_number || "",
          roll_number: st.roll_number || "",
          student_id: st.student_id || "",
          photo: st.photo || "",
          gender: st.gender || "",
          bloodGroup: st.bloodGroup || "",
          dateOfBirth: st.dateOfBirth || null,
          academicYear: st.academicYear || "",
          admissionDate: st.admissionDate || null,
          admissionStatus: st.admissionStatus || "Active",
          pendingDue: Number(st.pendingDue) || 0,
          boarding: st.boarding || null,
          transport: st.transport || null,
          hostel: st.hostel || null
        };
      });
    } else {
      guardianChildren = [];
    }
  } else if (role === "student") {
    const refObjectId = toObjectId(user.reference_id);
    let studentProfile = null;

    if (refObjectId) {
      studentProfile = await db.collection("students").findOne({ _id: refObjectId });
    }
    if (!studentProfile) {
      studentProfile = await db.collection("students").findOne({ userId: user._id });
    }

    if (studentProfile) {
      const fullName =
        [studentProfile.firstName, studentProfile.lastName].filter(Boolean).join(" ").trim() ||
        studentProfile.name ||
        user.name ||
        user.username;
      const studentPhoto = studentProfile.photo || user.avatar || user.photo || "";
      userPayload.student_id = studentProfile._id;
      userPayload.name = fullName;
      userPayload.phone = studentProfile.phone || studentProfile.mobile || user.phone || "";
      userPayload.email = studentProfile.email || user.email || "";
      userPayload.avatar = studentPhoto;
      userPayload.photo = studentPhoto;
      userPayload.signature = studentProfile.signature || user.signature || "";
    }
  } else if (["teacher", "talimat", "accountant", "staff", "admin", "mohtamim"].includes(role)) {
    const refObjectId = toObjectId(user.reference_id);
    let staffProfile = null;

    if (refObjectId) {
      staffProfile = await db.collection("staff").findOne({ _id: refObjectId });
    }
    if (!staffProfile) {
      staffProfile = await db.collection("staff").findOne({ userId: user._id });
    }

    const portalAdminName = sharedPortalSettings?.profile?.adminName || "";
    const portalAdminPhoto = sharedPortalSettings?.profile?.adminPhoto || "";
    const portalAdminSignature = sharedPortalSettings?.profile?.adminSignature || "";

    if (staffProfile) {
      const resolvedAvatar =
        staffProfile.photo ||
        user.avatar ||
        user.photo ||
        (["admin", "mohtamim"].includes(role) ? portalAdminPhoto : "") ||
        "";
      const resolvedSignature =
        staffProfile.signature ||
        user.signature ||
        (["admin", "mohtamim"].includes(role) ? portalAdminSignature : "") ||
        "";
      userPayload.staff_id = staffProfile._id;
      userPayload.name = staffProfile.name || user.name || portalAdminName || user.username;
      userPayload.phone = staffProfile.phone || user.phone || "";
      userPayload.email = staffProfile.email || user.email || "";
      userPayload.designation = staffProfile.designation || (["admin", "mohtamim"].includes(role) ? (sharedPortalSettings?.profile?.designation || "মুহতামিম / অধ্যক্ষ") : "");
      userPayload.department = staffProfile.department || "";
      userPayload.avatar = resolvedAvatar;
      userPayload.photo = resolvedAvatar;
      userPayload.signature = resolvedSignature;
    } else {
      const resolvedAvatar =
        user.avatar ||
        user.photo ||
        (["admin", "mohtamim"].includes(role) ? portalAdminPhoto : "") ||
        "";
      const resolvedSignature =
        (["admin", "mohtamim"].includes(role) ? portalAdminSignature : "") ||
        user.signature ||
        "";
      userPayload.name =
        user.name ||
        (["admin", "mohtamim"].includes(role) ? portalAdminName : "") ||
        user.username;
      userPayload.designation = ["admin", "mohtamim"].includes(role)
        ? (sharedPortalSettings?.profile?.designation || "মুহতামিম / অধ্যক্ষ")
        : "";
      userPayload.avatar = resolvedAvatar;
      userPayload.photo = resolvedAvatar;
      userPayload.signature = resolvedSignature;
    }
  }

  return { userPayload, madrasa, guardianChildren };
};

const authController = {
  login: async (req, res) => {
    const { email, username, password } = req.body;
    const identifier = (email || username || "").trim();

    if (!identifier || !password) {
      return res.status(400).json({ success: false, message: "Email/Username and password are required" });
    }

    const { db } = await mongoConnect();

    try {
      // Find user by email, username, or phone
      const user = await db.collection("users").findOne({
        $or: [{ email: identifier }, { username: identifier }, { phone: identifier }]
      });

      if (!user) {
        return res.status(401).json({ success: false, message: "Invalid credentials" });
      }

      // Check password
      const isMatch = await authService.comparePassword(password, user.password);
      if (!isMatch) {
        return res.status(401).json({ success: false, message: "Invalid credentials" });
      }

      // Generate Tokens (normalizes legacy 'parent' role to 'guardian')
      const accessToken = authService.generateAccessToken(user);
      const refreshToken = authService.generateRefreshToken(user);

      // Store Refresh Token
      await db.collection("refresh_tokens").insertOne({
        token: refreshToken,
        user_id: user._id,
        created_at: new Date(),
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days
      });

      const { userPayload, guardianChildren } = await buildAuthSessionPayload(db, user);

      res.status(200).json({
        success: true,
        message: "Login successful",
        data: {
          accessToken,
          refreshToken,
          user: userPayload,
          ...(guardianChildren !== undefined ? { guardianChildren } : {})
        }
      });

    } catch (error) {
      console.error("Login Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
      // client.close();
    }
  },

  refreshToken: async (req, res) => {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return res.status(400).json({ success: false, message: "Refresh Token is required" });
    }

    const { db, client } = await mongoConnect();

    try {
      // Verify signature
      const decoded = authService.verifyRefreshToken(refreshToken);
      if (!decoded) {
        return res.status(403).json({ success: false, message: "Invalid Refresh Token" });
      }

      // Check existence in DB
      const storedToken = await db.collection("refresh_tokens").findOne({ token: refreshToken });
      if (!storedToken) {
        return res.status(403).json({ success: false, message: "Refresh Token not found or revoked" });
      }

      // Fetch User to get latest role/info
      const user = await db.collection("users").findOne({ _id: new ObjectId(decoded.userId) });
      if (!user) {
        return res.status(403).json({ success: false, message: "User not found" });
      }

      // Generate new Access Token
      const newAccessToken = authService.generateAccessToken(user);

      res.status(200).json({
        success: true,
        accessToken: newAccessToken
      });

    } catch (error) {
      console.error("Refresh Token Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
      // client.close();
    }
  },

  logout: async (req, res) => {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.sendStatus(204); // No content

    const { db, client } = await mongoConnect();

    try {
      await db.collection("refresh_tokens").deleteOne({ token: refreshToken });
      res.status(200).json({ success: true, message: "Logged out successfully" });
    } catch (error) {
      console.error("Logout Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
      // client.close();
    }
  },

  me: async (req, res) => {
    const { db } = await mongoConnect();
    try {
      const user = await db.collection("users").findOne({ _id: new ObjectId(req.user.userId) });
      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      const { userPayload, madrasa, guardianChildren } = await buildAuthSessionPayload(db, user);

      res.status(200).json({
        success: true,
        data: {
          user: userPayload,
          madrasa,
          ...(guardianChildren !== undefined ? { guardianChildren } : {})
        }
      });
    } catch (error) {
      console.error("Get Profile Error:", error);
      res.status(500).json({ success: false, message: "Internal server error" });
    }
  },

  updateProfile: async (req, res) => {
    const { db } = await mongoConnect();
    try {
      const userId = toObjectId(req.user?.userId);
      if (!userId) {
        return res.status(401).json({ success: false, message: "Invalid session" });
      }

      const user = await db.collection("users").findOne({ _id: userId });
      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      const role = authService.normalizeRole(user.role);
      const { name, phone, email, avatar, photo, signature } = req.body || {};

      const userUpdates = { updated_at: new Date() };
      if (typeof name === "string" && name.trim()) userUpdates.name = name.trim();
      if (phone !== undefined) userUpdates.phone = String(phone || "").trim();
      if (email !== undefined) userUpdates.email = String(email || "").trim();

      const nextPhoto = photo !== undefined ? photo : avatar;
      if (nextPhoto !== undefined) {
        const cleanPhoto = typeof nextPhoto === "string" ? nextPhoto.trim() : "";
        userUpdates.avatar = cleanPhoto;
        userUpdates.photo = cleanPhoto;
      }

      if (signature !== undefined) {
        userUpdates.signature = typeof signature === "string" ? signature.trim() : "";
      }

      await db.collection("users").updateOne({ _id: userId }, { $set: userUpdates });

      const refId = toObjectId(user.reference_id);
      if (role === "guardian") {
        const parentQuery = refId ? { _id: refId } : { userId };
        const parentUpdates = { updated_at: Date.now() };
        if (userUpdates.email !== undefined) parentUpdates.email = userUpdates.email;
        if (userUpdates.signature !== undefined) parentUpdates.signature = userUpdates.signature;
        await db.collection("parents").updateOne(parentQuery, { $set: parentUpdates });
      } else if (role === "student") {
        const studentQuery = refId ? { _id: refId } : { userId };
        const studentUpdates = { updated_at: Date.now() };
        if (userUpdates.phone !== undefined) studentUpdates.phone = userUpdates.phone;
        if (userUpdates.email !== undefined) studentUpdates.email = userUpdates.email;
        if (nextPhoto !== undefined) studentUpdates.photo = userUpdates.photo;
        if (userUpdates.signature !== undefined) studentUpdates.signature = userUpdates.signature;
        await db.collection("students").updateOne(studentQuery, { $set: studentUpdates });
      } else if (["teacher", "talimat", "accountant", "staff", "admin", "mohtamim"].includes(role)) {
        const staffQuery = refId ? { _id: refId } : { userId };
        const staffUpdates = { updated_at: Date.now() };
        if (userUpdates.name !== undefined) staffUpdates.name = userUpdates.name;
        if (userUpdates.phone !== undefined) staffUpdates.phone = userUpdates.phone;
        if (userUpdates.email !== undefined) staffUpdates.email = userUpdates.email;
        if (nextPhoto !== undefined) staffUpdates.photo = userUpdates.photo;
        if (userUpdates.signature !== undefined) staffUpdates.signature = userUpdates.signature;
        await db.collection("staff").updateOne(staffQuery, { $set: staffUpdates });

        if (["admin", "mohtamim"].includes(role) && user.madrasa_id && userUpdates.signature !== undefined) {
          const madrasaOid = toObjectId(user.madrasa_id);
          await db.collection("portal_settings").updateOne(
            { madrasa_id: madrasaOid || user.madrasa_id },
            {
              $set: {
                "profile.adminSignature": userUpdates.signature,
                updated_at: new Date()
              }
            }
          );
        }
      }

      const refreshedUser = await db.collection("users").findOne({ _id: userId });
      const { userPayload, madrasa, guardianChildren } = await buildAuthSessionPayload(db, refreshedUser);

      res.status(200).json({
        success: true,
        message: "প্রোফাইল ও স্বাক্ষর সফলভাবে সংরক্ষণ করা হয়েছে",
        data: {
          user: userPayload,
          madrasa,
          ...(guardianChildren !== undefined ? { guardianChildren } : {})
        }
      });
    } catch (error) {
      console.error("Update Profile Error:", error);
      res.status(500).json({ success: false, message: "প্রোফাইল আপডেট করতে সমস্যা হয়েছে" });
    }
  },

  changePassword: async (req, res) => {
    const { db } = await mongoConnect();
    try {
      const userId = toObjectId(req.user?.userId);
      const { currentPassword, newPassword } = req.body || {};
      if (!currentPassword || !newPassword || String(newPassword).length < 6) {
        return res.status(400).json({
          success: false,
          message: "সঠিক বর্তমান পাসওয়ার্ড ও কমপক্ষে ৬ অক্ষরের নতুন পাসওয়ার্ড দিন"
        });
      }

      const dbUser = await db.collection("users").findOne({ _id: userId });
      if (!dbUser) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      const isMatch = await authService.comparePassword(currentPassword, dbUser.password);
      if (!isMatch) {
        return res.status(400).json({ success: false, message: "বর্তমান পাসওয়ার্ডটি সঠিক নয়" });
      }

      const hashedPassword = await authService.hashPassword(newPassword);
      await db.collection("users").updateOne(
        { _id: dbUser._id },
        { $set: { password: hashedPassword, updated_at: new Date() } }
      );

      res.status(200).json({
        success: true,
        message: "পাসওয়ার্ড সফলভাবে পরিবর্তন করা হয়েছে"
      });
    } catch (error) {
      console.error("Change Password Error:", error);
      res.status(500).json({ success: false, message: "পাসওয়ার্ড পরিবর্তন করা যায়নি" });
    }
  }
};

module.exports = authController;
