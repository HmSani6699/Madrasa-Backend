const root = process.cwd();
const mongoConnect = require(`${root}/services/mongo-connect`);
const { ensureAllMadrasaCodes } = require(`${root}/services/madrasaCode.service`);

const BN_MONTHS = [
  "জানু",
  "ফেব্রু",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টে",
  "অক্টো",
  "নভে",
  "ডিসে"
];

const normalizeStatus = (status) => {
  const raw = String(status || "Active").trim().toLowerCase();
  if (raw === "suspended") return "Suspended";
  if (raw === "blocked") return "Blocked";
  if (raw === "pending") return "Pending";
  return "Active";
};

const normalizePlanLabel = (madrasa) => {
  const rawPlan = madrasa?.subscription?.plan || madrasa?.plan || "Basic";
  const str = String(rawPlan).trim();
  if (!str) return "Basic";
  return str.charAt(0).toUpperCase() + str.slice(1);
};

const getMonthlyEquivalentPrice = (madrasa) => {
  const sub = madrasa?.subscription || {};
  const price = Number(sub.price || 0);
  if (!Number.isFinite(price) || price <= 0) return 0;
  const cycle = String(sub.billingCycle || "monthly").toLowerCase();
  return cycle === "yearly" ? Math.round(price / 12) : price;
};

const computeBillingHealth = (madrasa, todayMidnight) => {
  const sub = madrasa?.subscription || {};
  const nextRaw = sub.nextBillingDate;
  if (!nextRaw) return { daysRemaining: null, category: "no-cycle" };

  const due = new Date(nextRaw);
  if (Number.isNaN(due.getTime())) return { daysRemaining: null, category: "no-cycle" };

  due.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((due.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24));
  const status = normalizeStatus(madrasa?.status);

  if (status === "Suspended" || status === "Blocked") {
    return { daysRemaining: diffDays, category: "suspended" };
  }
  if (diffDays < 0) return { daysRemaining: diffDays, category: "overdue" };
  if (diffDays <= 7) return { daysRemaining: diffDays, category: "due-soon" };
  return { daysRemaining: diffDays, category: "active" };
};

const safeDate = (doc) => {
  const raw = doc?.created_at || doc?.createdAt || doc?.updated_at || doc?.updatedAt;
  if (!raw) return null;
  const dt = new Date(raw);
  return Number.isNaN(dt.getTime()) ? null : dt;
};

const dashboardController = {
  getDashboardOverview: async (req, res) => {
    try {
      const { db } = await mongoConnect();
      await ensureAllMadrasaCodes(db);

      const currentYear = new Date().getFullYear();
      const requestedYear = Number(req.query.year);
      const selectedYear =
        Number.isInteger(requestedYear) && requestedYear >= 2020 && requestedYear <= currentYear + 1
          ? requestedYear
          : currentYear;

      const [
        madrasas,
        studentCountsAgg,
        adminUsers,
        totalStudentsCount,
        totalUsersCount,
        userRolesAgg,
        plans,
        smsRecharges,
        totalSmsSent,
        demoRequests,
        contactMessages,
        activeReviewsCount,
        totalReviewsCount,
        activeServicesCount,
        totalServicesCount
      ] = await Promise.all([
        db.collection("madrasas").find().sort({ created_at: -1, _id: -1 }).toArray(),
        db.collection("students").aggregate([{ $group: { _id: "$madrasa_id", count: { $sum: 1 } } }]).toArray(),
        db
          .collection("users")
          .find({ role: "admin" }, { projection: { username: 1, name: 1, email: 1, phone: 1, madrasa_id: 1 } })
          .toArray(),
        db.collection("students").countDocuments(),
        db.collection("users").countDocuments(),
        db.collection("users").aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]).toArray(),
        db.collection("plans").find().sort({ order: 1, created_at: 1 }).toArray(),
        db.collection("sms_recharges").find().sort({ created_at: -1, _id: -1 }).toArray(),
        db.collection("sms_logs").countDocuments(),
        db.collection("demo_requests").find().sort({ createdAt: -1, _id: -1 }).toArray(),
        db.collection("contact_messages").find().sort({ createdAt: -1, _id: -1 }).toArray(),
        db.collection("video_reviews").countDocuments({ isActive: { $ne: false } }),
        db.collection("video_reviews").countDocuments(),
        db.collection("additional_services").countDocuments({ isActive: { $ne: false } }),
        db.collection("additional_services").countDocuments()
      ]);

      // Map per-madrasa student counts & admin contact info
      const studentMap = new Map();
      studentCountsAgg.forEach((row) => {
        if (row?._id) studentMap.set(String(row._id), Number(row.count || 0));
      });

      const adminMap = new Map();
      adminUsers.forEach((u) => {
        if (u?.madrasa_id) adminMap.set(String(u.madrasa_id), u);
      });

      const madrasaNameMap = new Map();
      madrasas.forEach((m) => {
        madrasaNameMap.set(String(m._id), m.name);
      });

      const now = new Date();
      const todayMidnight = new Date(now);
      todayMidnight.setHours(0, 0, 0, 0);

      const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

      let activeMadrasas = 0;
      let suspendedMadrasas = 0;
      let blockedMadrasas = 0;
      let newThisMonth = 0;
      let newLastMonth = 0;
      let estimatedMRR = 0;
      let totalActiveSubscriptionValue = 0;
      let totalStudentCapacity = 0;
      let totalSmsWalletBalance = 0;
      let overdueCount = 0;
      let dueSoonCount = 0;

      const planAccumulator = new Map();
      const yearSet = new Set([currentYear, selectedYear]);
      const billingWatchlist = [];

      const enrichedMadrasas = madrasas.map((m) => {
        const idStr = String(m._id);
        const students = studentMap.get(idStr) || 0;
        const admin = adminMap.get(idStr);
        const status = normalizeStatus(m.status);
        const plan = normalizePlanLabel(m);
        const sub = m.subscription || {};
        const studentLimit = Number(sub.studentLimit !== undefined ? sub.studentLimit : 150);
        const price = Number(sub.price || 0);
        const billingCycle = String(sub.billingCycle || "monthly").toLowerCase();
        const monthlyEq = getMonthlyEquivalentPrice(m);
        const createdAt = safeDate(m);
        const billingHealth = computeBillingHealth(m, todayMidnight);

        if (createdAt) {
          yearSet.add(createdAt.getFullYear());
          if (createdAt >= startOfThisMonth) newThisMonth += 1;
          else if (createdAt >= startOfLastMonth && createdAt < startOfThisMonth) newLastMonth += 1;
        }

        if (status === "Active") {
          activeMadrasas += 1;
          estimatedMRR += monthlyEq;
          totalActiveSubscriptionValue += price;
        } else if (status === "Suspended") {
          suspendedMadrasas += 1;
        } else if (status === "Blocked") {
          blockedMadrasas += 1;
        }

        if (studentLimit > 0) {
          totalStudentCapacity += studentLimit;
        }
        totalSmsWalletBalance += Number(m.smsWalletBalance || 0);

        if (billingHealth.category === "overdue") overdueCount += 1;
        else if (billingHealth.category === "due-soon") dueSoonCount += 1;

        if (billingHealth.category === "overdue" || billingHealth.category === "due-soon") {
          billingWatchlist.push({
            _id: m._id,
            name: m.name,
            madrasa_code: m.madrasa_code,
            plan,
            billingCycle,
            price,
            nextBillingDate: sub.nextBillingDate || null,
            daysRemaining: billingHealth.daysRemaining,
            category: billingHealth.category,
            status
          });
        }

        const planKey = plan.toLowerCase();
        const prevPlanEntry = planAccumulator.get(planKey) || {
          name: plan,
          count: 0,
          activeCount: 0,
          mrr: 0,
          students: 0
        };
        prevPlanEntry.count += 1;
        if (status === "Active") {
          prevPlanEntry.activeCount += 1;
          prevPlanEntry.mrr += monthlyEq;
        }
        prevPlanEntry.students += students;
        planAccumulator.set(planKey, prevPlanEntry);

        return {
          _id: m._id,
          madrasa_code: m.madrasa_code,
          name: m.name,
          slug: m.slug,
          location: m.address || "N/A",
          address: m.address || "",
          admin: admin?.username || admin?.name || "N/A",
          email: admin?.email || m.contact_email || "N/A",
          phone: admin?.phone || "N/A",
          students,
          studentLimit,
          plan,
          status,
          subscription: {
            ...sub,
            plan: sub.plan || plan.toLowerCase(),
            billingCycle,
            price,
            studentLimit
          },
          smsWalletBalance: Number(m.smsWalletBalance || 0),
          billingHealth,
          created_at: m.created_at || null
        };
      });

      billingWatchlist.sort((a, b) => (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999));

      // Growth rate calculation (this month vs last month)
      let growthRatePercent = 0;
      if (newLastMonth > 0) {
        growthRatePercent = Math.round(((newThisMonth - newLastMonth) / newLastMonth) * 100);
      } else if (newThisMonth > 0) {
        growthRatePercent = 100;
      }

      // SMS Recharges Summary
      let pendingRechargesCount = 0;
      let pendingRechargesAmount = 0;
      let approvedRechargesCount = 0;
      let approvedRechargesAmount = 0;
      const pendingRechargeItems = [];

      smsRecharges.forEach((r) => {
        const amt = Number(r.amount || 0);
        const dt = safeDate(r);
        if (dt) yearSet.add(dt.getFullYear());

        if (r.status === "Pending") {
          pendingRechargesCount += 1;
          pendingRechargesAmount += amt;
          if (pendingRechargeItems.length < 5) {
            pendingRechargeItems.push({
              _id: r._id,
              madrasaId: r.madrasaId,
              madrasaName: r.madrasaName || madrasaNameMap.get(String(r.madrasaId)) || "Unknown Madrasa",
              amount: amt,
              paymentMethod: r.paymentMethod || r.method || "Manual",
              transactionId: r.transactionId || r.trxId || "",
              created_at: r.created_at || r.createdAt || null
            });
          }
        } else if (r.status === "Approved") {
          approvedRechargesCount += 1;
          approvedRechargesAmount += amt;
        }
      });

      // Monthly Chart Data for Selected Year
      const monthlyAnalytics = BN_MONTHS.map((label, idx) => ({
        monthIndex: idx,
        month: label,
        subscriptionRevenue: 0,
        smsRevenue: 0,
        totalRevenue: 0,
        newMadrasas: 0
      }));

      madrasas.forEach((m) => {
        const dt = safeDate(m);
        if (!dt || dt.getFullYear() !== selectedYear) return;
        const mIdx = dt.getMonth();
        const price = Number(m?.subscription?.price || 0);
        monthlyAnalytics[mIdx].newMadrasas += 1;
        if (normalizeStatus(m.status) === "Active" && Number.isFinite(price)) {
          monthlyAnalytics[mIdx].subscriptionRevenue += price;
        }
      });

      smsRecharges.forEach((r) => {
        if (r.status !== "Approved") return;
        const dt = safeDate(r);
        if (!dt || dt.getFullYear() !== selectedYear) return;
        const mIdx = dt.getMonth();
        monthlyAnalytics[mIdx].smsRevenue += Number(r.amount || 0);
      });

      let yearlyTotalRevenue = 0;
      let yearlyNewMadrasas = 0;
      let yearlySmsRevenue = 0;

      monthlyAnalytics.forEach((row) => {
        row.totalRevenue = row.subscriptionRevenue + row.smsRevenue;
        yearlyTotalRevenue += row.totalRevenue;
        yearlyNewMadrasas += row.newMadrasas;
        yearlySmsRevenue += row.smsRevenue;
      });

      // Demo Requests Summary
      const demoStats = { total: demoRequests.length, pending: 0, contacted: 0, portal_created: 0, rejected: 0 };
      const recentDemos = [];
      demoRequests.forEach((d) => {
        const st = d.status || "pending";
        if (demoStats[st] !== undefined) demoStats[st] += 1;
        if (recentDemos.length < 5) {
          recentDemos.push({
            _id: d._id,
            madrasaName: d.madrasaName,
            applicantName: d.applicantName,
            whatsapp: d.whatsapp,
            district: d.district || "",
            status: st,
            createdAt: d.createdAt || d.created_at || null
          });
        }
      });

      // Contact Messages Summary
      const contactStats = { total: contactMessages.length, unread: 0, read: 0, replied: 0, resolved: 0 };
      const recentContacts = [];
      contactMessages.forEach((c) => {
        const st = c.status || "unread";
        if (contactStats[st] !== undefined) contactStats[st] += 1;
        if (recentContacts.length < 5) {
          recentContacts.push({
            _id: c._id,
            name: c.name,
            phone: c.phone,
            email: c.email,
            message: c.message,
            status: st,
            createdAt: c.createdAt || c.created_at || null
          });
        }
      });

      // User Role Breakdown
      const roleCounts = {};
      userRolesAgg.forEach((r) => {
        if (r?._id) roleCounts[r._id] = Number(r.count || 0);
      });

      const capacityUtilization =
        totalStudentCapacity > 0
          ? Math.min(100, Math.round((totalStudentsCount / totalStudentCapacity) * 100))
          : 0;

      const planDistribution = Array.from(planAccumulator.values()).sort((a, b) => b.count - a.count);
      const availableYears = Array.from(yearSet).sort((a, b) => b - a);

      return res.status(200).json({
        success: true,
        data: {
          kpis: {
            totalMadrasas: madrasas.length,
            activeMadrasas,
            suspendedMadrasas,
            blockedMadrasas,
            newThisMonth,
            newLastMonth,
            growthRatePercent,
            totalStudents: totalStudentsCount,
            totalStudentCapacity,
            capacityUtilization,
            totalUsers: totalUsersCount,
            roleCounts,
            estimatedMRR,
            totalActiveSubscriptionValue,
            approvedRechargesAmount,
            approvedRechargesCount,
            pendingRechargesCount,
            pendingRechargesAmount,
            totalSmsSent,
            totalSmsWalletBalance,
            overdueCount,
            dueSoonCount
          },
          inbox: {
            pendingDemos: demoStats.pending,
            unreadMessages: contactStats.unread,
            pendingSmsRecharges: pendingRechargesCount,
            billingAlerts: overdueCount + dueSoonCount
          },
          charts: {
            selectedYear,
            availableYears,
            monthlyAnalytics,
            yearlySummary: {
              totalRevenue: yearlyTotalRevenue,
              newMadrasas: yearlyNewMadrasas,
              smsRevenue: yearlySmsRevenue
            },
            planDistribution
          },
          recentMadrasas: enrichedMadrasas.slice(0, 10),
          billingWatchlist: billingWatchlist.slice(0, 6),
          recentActivity: {
            demos: recentDemos,
            demoStats,
            contacts: recentContacts,
            contactStats,
            pendingRecharges: pendingRechargeItems
          },
          platformContent: {
            totalPlans: plans.length,
            activePlans: plans.filter((p) => p.isActive !== false).length,
            activeReviews: activeReviewsCount,
            totalReviews: totalReviewsCount,
            activeServices: activeServicesCount,
            totalServices: totalServicesCount
          }
        }
      });
    } catch (error) {
      console.error("Super Admin Dashboard Error:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to load super admin dashboard analytics."
      });
    }
  }
};

module.exports = dashboardController;
