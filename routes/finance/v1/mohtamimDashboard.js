const { ObjectId } = require("mongodb");
const mongoConnect = require(`${process.cwd()}/services/mongo-connect`);
const { getPanelNoticeFeed } = require(`${process.cwd()}/routes/events/v1/helpers`);

const MONTH_NAMES_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTH_NAMES_BN = [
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
  "ডিসে",
];

const getMadrasaFilter = (madrasaId) => {
  if (!madrasaId) return madrasaId;
  return ObjectId.isValid(madrasaId)
    ? { $in: [madrasaId.toString(), new ObjectId(madrasaId)] }
    : madrasaId;
};

const getBangladeshNow = () => {
  const now = new Date();
  const bdStr = now.toLocaleString("en-US", { timeZone: "Asia/Dhaka" });
  return new Date(bdStr);
};

const toBDDateParts = (rawDate) => {
  if (!rawDate) return null;
  const dt = new Date(rawDate);
  if (Number.isNaN(dt.getTime())) return null;
  const bdStr = dt.toLocaleString("en-US", { timeZone: "Asia/Dhaka" });
  const bd = new Date(bdStr);
  if (Number.isNaN(bd.getTime())) return null;
  const y = bd.getFullYear();
  const m = bd.getMonth();
  const d = bd.getDate();
  const key = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { year: y, monthIndex: m, day: d, dateKey: key, timestamp: dt.getTime() };
};

const resolveMonthIndex = (rawMonth) => {
  if (rawMonth === undefined || rawMonth === null || rawMonth === "") return -1;
  const str = String(rawMonth).trim();
  if (/^\d{4}-\d{2}/.test(str)) {
    const m = parseInt(str.slice(5, 7), 10) - 1;
    return m >= 0 && m <= 11 ? m : -1;
  }
  const num = parseInt(str, 10);
  if (!Number.isNaN(num) && num >= 1 && num <= 12) return num - 1;
  const lower = str.toLowerCase();
  const idx = MONTH_NAMES_EN.findIndex((m) => m.toLowerCase().startsWith(lower.slice(0, 3)));
  return idx;
};

const resolveBillYearMonth = (doc) => {
  if (doc?.month && /^\d{4}-\d{2}/.test(String(doc.month))) {
    const str = String(doc.month);
    return {
      year: parseInt(str.slice(0, 4), 10),
      monthIndex: parseInt(str.slice(5, 7), 10) - 1,
    };
  }
  const mIdx = resolveMonthIndex(doc?.month);
  const y = doc?.year ? parseInt(doc.year, 10) : null;
  if (mIdx >= 0 && y && !Number.isNaN(y)) {
    return { year: y, monthIndex: mIdx };
  }
  const parts = toBDDateParts(doc?.created_at || doc?.date);
  if (parts) return { year: parts.year, monthIndex: parts.monthIndex };
  return null;
};

const calcPercentChange = (current, previous) => {
  if (!previous) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
};

const getMohtamimDashboard = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);

    const bdNow = getBangladeshNow();
    const currentYear = bdNow.getFullYear();
    const currentMonthIndex = bdNow.getMonth();
    const todayKey = `${currentYear}-${String(currentMonthIndex + 1).padStart(2, "0")}-${String(
      bdNow.getDate()
    ).padStart(2, "0")}`;

    const requestedYear = parseInt(req.query.year, 10);
    const selectedYear = !Number.isNaN(requestedYear) && requestedYear > 2000 ? requestedYear : currentYear;

    const prevMonthDate = new Date(currentYear, currentMonthIndex - 1, 1);
    const prevMonthYear = prevMonthDate.getFullYear();
    const prevMonthIndex = prevMonthDate.getMonth();

    const bdStart = new Date(`${todayKey}T00:00:00+06:00`);
    const bdEnd = new Date(`${todayKey}T23:59:59.999+06:00`);

    const [
      transactions,
      bazarItems,
      accounts,
      students,
      classes,
      sections,
      staffList,
      subjectsCount,
      studentFees,
      boardingBills,
      transportBills,
      boardingStudents,
      allTodayAttendance,
      exams,
      examNames,
      smsLogs,
      donations,
      salaryRecords,
      pendingOnlineAdmissions,
    ] = await Promise.all([
      db
        .collection("transactions")
        .find({
          madrasa_id: madrasaFilter,
          status: { $ne: "Voided" },
          is_voided: { $ne: true },
        })
        .sort({ date: -1, created_at: -1 })
        .toArray(),
      db.collection("boarding_bazar").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("accounts").find({ madrasa_id: madrasaFilter }).sort({ name: 1 }).toArray(),
      db.collection("students").find({ madrasa_id: madrasaFilter }).sort({ created_at: -1 }).toArray(),
      db.collection("classes").find({ madrasa_id: madrasaFilter, status: { $ne: "inactive" } }).sort({ name: 1 }).toArray(),
      db.collection("sections").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("staff").find({ madrasa_id: madrasaFilter, status: { $ne: "Inactive" } }).toArray(),
      db.collection("subjects").countDocuments({ madrasa_id: madrasaFilter, status: { $ne: "inactive" } }),
      db.collection("student_fees").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("boarding_bills").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("transport_bills").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("boarding_students").find({ madrasa_id: madrasaFilter, status: "Active" }).toArray(),
      db
        .collection("attendance")
        .find({
          madrasa_id: madrasaFilter,
          date: { $gte: bdStart, $lte: bdEnd },
        })
        .toArray(),
      db.collection("exams").find({ madrasa_id: madrasaFilter }).sort({ start_date: 1 }).toArray(),
      db.collection("exam_names").find({ madrasa_id: madrasaFilter }).toArray(),
      db.collection("sms_logs").find({ madrasa_id: madrasaFilter }).sort({ created_at: -1 }).limit(10).toArray(),
      db.collection("donations").find({ madrasa_id: madrasaFilter }).sort({ date: -1, created_at: -1 }).limit(10).toArray(),
      db.collection("monthly_salaries").find({ madrasa_id: madrasaFilter, paid_amount: { $gt: 0 } }).sort({ updated_at: -1 }).limit(10).toArray(),
      db.collection("online_admissions").countDocuments({ madrasa_id: madrasaFilter, status: { $in: ["Pending", "pending"] } }).catch(() => 0),
    ]);

    // Lookup maps
    const classMap = new Map(classes.map((c) => [c._id.toString(), c]));
    const sectionMap = new Map(sections.map((s) => [s._id.toString(), s]));
    const examNameMap = new Map(examNames.map((e) => [e._id.toString(), e.name]));

    const studentById = new Map();
    const studentByCode = new Map();
    const activeStudents = [];
    let inactiveStudentsCount = 0;

    for (const st of students) {
      const sid = st._id.toString();
      const fullName = `${st.firstName || ""} ${st.lastName || ""}`.trim() || st.name || "শিক্ষার্থী";
      const clsId = st.class_id ? st.class_id.toString() : "";
      const secId = st.section_id ? st.section_id.toString() : "";
      const info = {
        _id: sid,
        name: fullName,
        student_code: st.student_id || sid.slice(-6).toUpperCase(),
        roll_number: st.roll_number || "",
        class_id: clsId,
        class_name: classMap.get(clsId)?.name || "নির্ধারিত নয়",
        section_name: sectionMap.get(secId)?.name || "",
        gender: st.gender || "Male",
        photo: st.photo || "",
        status: st.admissionStatus || "Active",
        admissionDate: st.admissionDate || st.created_at,
        created_at: st.created_at || 0,
        pendingDue: st.pendingDue,
        phone: st.phone || "",
        boarding: st.boarding || null,
      };
      studentById.set(sid, info);
      if (st.student_id) studentByCode.set(String(st.student_id), info);

      if (String(st.admissionStatus || "Active").toLowerCase() === "inactive") {
        inactiveStudentsCount += 1;
      } else {
        activeStudents.push(info);
      }
    }

    // Fetch guardian phones for top due students later
    const guardianIds = [
      ...new Set(
        students
          .map((s) => (s.guardian_id && ObjectId.isValid(s.guardian_id) ? new ObjectId(s.guardian_id) : null))
          .filter(Boolean)
      ),
    ];
    const parents = guardianIds.length
      ? await db
          .collection("parents")
          .find({ _id: { $in: guardianIds } }, { projection: { fatherName: 1, contact: 1 } })
          .toArray()
      : [];
    const parentMap = new Map(parents.map((p) => [p._id.toString(), p]));
    const studentGuardianMap = new Map(
      students.map((s) => [s._id.toString(), s.guardian_id ? parentMap.get(s.guardian_id.toString()) : null])
    );

    // 1. Financial Calculations
    let totalIncome = 0;
    let totalExpense = 0;
    let todayIncome = 0;
    let todayExpense = 0;
    let thisMonthIncome = 0;
    let thisMonthExpense = 0;
    let prevMonthIncome = 0;
    let prevMonthExpense = 0;
    let thisMonthFeeCollected = 0;

    const availableYearsSet = new Set([currentYear, selectedYear]);
    const monthlyChart = Array.from({ length: 12 }, (_, idx) => ({
      month: MONTH_NAMES_BN[idx],
      monthEn: MONTH_NAMES_EN[idx],
      monthIndex: idx,
      income: 0,
      expense: 0,
      net: 0,
    }));

    const classFeeMap = new Map(
      classes.map((c) => [
        c._id.toString(),
        {
          classId: c._id.toString(),
          className: c.name || "Class",
          collected: 0,
          due: 0,
          studentCount: 0,
        },
      ])
    );

    for (const st of activeStudents) {
      if (classFeeMap.has(st.class_id)) {
        classFeeMap.get(st.class_id).studentCount += 1;
      }
    }

    for (const tx of transactions) {
      if (tx.type !== "Income" && tx.type !== "Expense") continue;
      const amount = Number(tx.amount || 0);
      const parts = toBDDateParts(tx.date || tx.created_at);
      if (parts) availableYearsSet.add(parts.year);

      if (tx.type === "Income") {
        totalIncome += amount;
        if (parts?.dateKey === todayKey) todayIncome += amount;
        if (parts?.year === currentYear && parts?.monthIndex === currentMonthIndex) {
          thisMonthIncome += amount;
          if (tx.category === "Fee") thisMonthFeeCollected += amount;
        }
        if (parts?.year === prevMonthYear && parts?.monthIndex === prevMonthIndex) {
          prevMonthIncome += amount;
        }
        if (parts?.year === selectedYear) {
          monthlyChart[parts.monthIndex].income += amount;
        }

        // Class-wise fee collection for selectedYear (or overall fees in selectedYear)
        if (tx.category === "Fee" && (!parts || parts.year === selectedYear)) {
          const st =
            studentById.get(String(tx.reference_id || "")) ||
            studentByCode.get(String(tx.student_id || "")) ||
            null;
          if (st?.class_id && classFeeMap.has(st.class_id)) {
            classFeeMap.get(st.class_id).collected += amount;
          }
        }
      } else if (tx.type === "Expense") {
        totalExpense += amount;
        if (parts?.dateKey === todayKey) todayExpense += amount;
        if (parts?.year === currentYear && parts?.monthIndex === currentMonthIndex) {
          thisMonthExpense += amount;
        }
        if (parts?.year === prevMonthYear && parts?.monthIndex === prevMonthIndex) {
          prevMonthExpense += amount;
        }
        if (parts?.year === selectedYear) {
          monthlyChart[parts.monthIndex].expense += amount;
        }
      }
    }

    for (const baz of bazarItems) {
      const amount = Number(baz.total_cost || 0);
      const parts = toBDDateParts(baz.date || baz.created_at);
      if (parts) availableYearsSet.add(parts.year);

      totalExpense += amount;
      if (parts?.dateKey === todayKey) todayExpense += amount;
      if (parts?.year === currentYear && parts?.monthIndex === currentMonthIndex) {
        thisMonthExpense += amount;
      }
      if (parts?.year === prevMonthYear && parts?.monthIndex === prevMonthIndex) {
        prevMonthExpense += amount;
      }
      if (parts?.year === selectedYear) {
        monthlyChart[parts.monthIndex].expense += amount;
      }
    }

    for (const m of monthlyChart) {
      m.net = m.income - m.expense;
    }

    const yearTotalIncome = monthlyChart.reduce((s, m) => s + m.income, 0);
    const yearTotalExpense = monthlyChart.reduce((s, m) => s + m.expense, 0);
    const yearNetBalance = yearTotalIncome - yearTotalExpense;
    const peakIncomeMonth = monthlyChart.reduce((best, cur) => (cur.income > best.income ? cur : best), monthlyChart[0]);
    const peakExpenseMonth = monthlyChart.reduce((best, cur) => (cur.expense > best.expense ? cur : best), monthlyChart[0]);
    const activeMonths = monthlyChart.filter((m) => m.income > 0 || m.expense > 0).length || 1;
    const avgMonthlyNet = Math.round(yearNetBalance / activeMonths);

    const currentBalance = accounts.reduce((s, a) => s + Number(a.balance || 0), 0);

    // 2. Dues & Billed Calculations (Tuition + Boarding + Transport)
    const invoiceDueMap = new Map();
    const monthlyDueTrend = Array.from({ length: 12 }, (_, idx) => ({
      month: MONTH_NAMES_BN[idx],
      monthIndex: idx,
      billed: 0,
      collected: 0,
      due: 0,
    }));

    let currentMonthBilled = 0;
    let currentMonthFeePaidFromBills = 0;

    for (const sf of studentFees) {
      const sid = String(sf.student_id || "");
      const netAmount = Math.max(0, Number(sf.amount || 0) - Number(sf.discount || 0));
      const paid = Math.max(0, Number(sf.paid_amount || 0));
      const due = Math.max(0, netAmount - paid);

      if (sf.status === "Unpaid" || sf.status === "Partial" || due > 0) {
        invoiceDueMap.set(sid, (invoiceDueMap.get(sid) || 0) + due);
      }

      const ym = resolveBillYearMonth(sf);
      if (ym) {
        if (ym.year === currentYear && ym.monthIndex === currentMonthIndex) {
          currentMonthBilled += netAmount;
          currentMonthFeePaidFromBills += paid;
        }
        if (ym.year === selectedYear && ym.monthIndex >= 0 && ym.monthIndex < 12) {
          monthlyDueTrend[ym.monthIndex].billed += netAmount;
          monthlyDueTrend[ym.monthIndex].collected += paid;
          monthlyDueTrend[ym.monthIndex].due += due;
        }
      }
    }

    const boardingDueMap = new Map();
    for (const bb of boardingBills) {
      const sid = String(bb.student_id || "");
      const due = Math.max(0, Number(bb.due_amount || 0));
      const paid = Math.max(0, Number(bb.paid_amount || 0));
      const totalAmt = Math.max(due + paid, Number(bb.total_amount || bb.amount || 0));

      if ((bb.status === "Unpaid" || bb.status === "Partial") && due > 0) {
        boardingDueMap.set(sid, (boardingDueMap.get(sid) || 0) + due);
      }
      const ym = resolveBillYearMonth(bb);
      if (ym) {
        if (ym.year === currentYear && ym.monthIndex === currentMonthIndex) {
          currentMonthBilled += totalAmt;
          currentMonthFeePaidFromBills += paid;
        }
        if (ym.year === selectedYear && ym.monthIndex >= 0 && ym.monthIndex < 12) {
          monthlyDueTrend[ym.monthIndex].billed += totalAmt;
          monthlyDueTrend[ym.monthIndex].collected += paid;
          monthlyDueTrend[ym.monthIndex].due += due;
        }
      }
    }

    const transportDueMap = new Map();
    for (const tb of transportBills) {
      const sid = String(tb.student_id || "");
      const due = Math.max(0, Number(tb.due_amount || 0));
      const paid = Math.max(0, Number(tb.paid_amount || 0));
      const totalAmt = Math.max(due + paid, Number(tb.total_amount || tb.amount || 0));

      if ((tb.status === "Unpaid" || tb.status === "Partial") && due > 0) {
        transportDueMap.set(sid, (transportDueMap.get(sid) || 0) + due);
      }
      const ym = resolveBillYearMonth(tb);
      if (ym) {
        if (ym.year === currentYear && ym.monthIndex === currentMonthIndex) {
          currentMonthBilled += totalAmt;
          currentMonthFeePaidFromBills += paid;
        }
        if (ym.year === selectedYear && ym.monthIndex >= 0 && ym.monthIndex < 12) {
          monthlyDueTrend[ym.monthIndex].billed += totalAmt;
          monthlyDueTrend[ym.monthIndex].collected += paid;
          monthlyDueTrend[ym.monthIndex].due += due;
        }
      }
    }

    let totalTuitionDue = 0;
    let totalBoardingDue = 0;
    let totalTransportDue = 0;
    const dueStudentRows = [];

    for (const st of students) {
      const sid = st._id.toString();
      const tuitionDue =
        st.pendingDue !== undefined
          ? Math.max(0, Number(st.pendingDue || 0))
          : invoiceDueMap.get(sid) || 0;
      const boardingDue = boardingDueMap.get(sid) || 0;
      const transportDue = transportDueMap.get(sid) || 0;
      const totalDue = tuitionDue + boardingDue + transportDue;

      totalTuitionDue += tuitionDue;
      totalBoardingDue += boardingDue;
      totalTransportDue += transportDue;

      const info = studentById.get(sid);
      if (info?.class_id && classFeeMap.has(info.class_id)) {
        classFeeMap.get(info.class_id).due += totalDue;
      }

      if (totalDue > 0) {
        const parent = studentGuardianMap.get(sid);
        dueStudentRows.push({
          _id: sid,
          name: info?.name || "শিক্ষার্থী",
          student_code: info?.student_code || "-",
          roll_number: info?.roll_number || "-",
          class_name: info?.class_name || "N/A",
          tuitionDue,
          boardingDue,
          transportDue,
          totalDue,
          guardianPhone: parent?.contact || info?.phone || "",
        });
      }
    }

    dueStudentRows.sort((a, b) => b.totalDue - a.totalDue);
    const totalDue = totalTuitionDue + totalBoardingDue + totalTransportDue;
    const dueStudentsCount = dueStudentRows.length;
    const avgDuePerStudent = dueStudentsCount > 0 ? Math.round(totalDue / dueStudentsCount) : 0;

    // Collection rate for current month or overall
    const monthlyDenominator = currentMonthBilled > 0 ? currentMonthBilled : totalIncome + totalDue;
    const monthlyNumerator = currentMonthBilled > 0 ? Math.max(currentMonthFeePaidFromBills, thisMonthFeeCollected) : totalIncome;
    const collectionRate = monthlyDenominator > 0 ? Math.min(100, Math.round((monthlyNumerator / monthlyDenominator) * 100)) : 0;

    // 3. Student & Attendance Analytics
    const studentAttMap = new Map();
    const staffAttMap = new Map();
    for (const att of allTodayAttendance) {
      if (att.type === "staff") {
        staffAttMap.set(String(att.staff_id || ""), att.status);
      } else {
        studentAttMap.set(String(att.student_id || ""), att);
      }
    }

    let presentToday = 0;
    let absentToday = 0;
    let lateToday = 0;
    let leaveToday = 0;

    const classAttMap = new Map(
      classes.map((c) => [
        c._id.toString(),
        {
          classId: c._id.toString(),
          className: c.name || "Class",
          totalStudents: 0,
          present: 0,
          absent: 0,
          late: 0,
          marked: 0,
        },
      ])
    );

    let maleCount = 0;
    let femaleCount = 0;
    let otherGenderCount = 0;
    const boardingStudentMap = new Map(
      boardingStudents.map((b) => [String(b.student_id || ""), b])
    );
    let residentialCount = 0;
    let lillahCount = 0;

    for (const st of activeStudents) {
      const g = String(st.gender || "Male").toLowerCase();
      if (g === "female") femaleCount += 1;
      else if (g === "other") otherGenderCount += 1;
      else maleCount += 1;

      const bRec = boardingStudentMap.get(st._id);
      const resType = bRec?.residential_type || st.boarding?.residential_type || "";
      if (bRec || st.boarding?.enrolled) {
        if (String(resType).toLowerCase() === "lillah") lillahCount += 1;
        else residentialCount += 1;
      }

      if (st.class_id && classAttMap.has(st.class_id)) {
        classAttMap.get(st.class_id).totalStudents += 1;
      }

      const att = studentAttMap.get(st._id);
      if (att) {
        const status = att.status;
        if (status === "Present") presentToday += 1;
        else if (status === "Late") {
          presentToday += 1;
          lateToday += 1;
        } else if (status === "Absent") absentToday += 1;
        else if (status === "Leave" || status === "Excused") leaveToday += 1;

        if (st.class_id && classAttMap.has(st.class_id)) {
          const row = classAttMap.get(st.class_id);
          row.marked += 1;
          if (status === "Present" || status === "Late") row.present += 1;
          else if (status === "Absent") row.absent += 1;
          if (status === "Late") row.late += 1;
        }
      }
    }

    const totalActiveStudents = activeStudents.length;
    const nonResidentialCount = Math.max(0, totalActiveStudents - residentialCount - lillahCount);
    const markedStudentsToday = studentAttMap.size;
    const presentRateToday =
      markedStudentsToday > 0
        ? Math.round((presentToday / markedStudentsToday) * 100)
        : totalActiveStudents > 0
          ? 0
          : 0;
    const absentRateToday =
      markedStudentsToday > 0 ? Math.round((absentToday / markedStudentsToday) * 100) : 0;

    let staffPresentToday = 0;
    for (const status of staffAttMap.values()) {
      if (status === "Present" || status === "Late") staffPresentToday += 1;
    }

    // 4. Recent Activity, Payments, Exams, Notices & Audit Feed
    const recentAdmissions = activeStudents.slice(0, 6).map((st) => ({
      _id: st._id,
      name: st.name,
      student_code: st.student_code,
      roll_number: st.roll_number,
      className: st.class_name,
      sectionName: st.section_name,
      photo: st.photo,
      admissionDate: st.admissionDate,
      created_at: st.created_at,
      status: st.status,
    }));

    const recentPayments = transactions
      .filter((tx) => tx.type === "Income")
      .slice(0, 6)
      .map((tx) => {
        const st =
          studentById.get(String(tx.reference_id || "")) ||
          studentByCode.get(String(tx.student_id || "")) ||
          null;
        const heads =
          Array.isArray(tx.fee_details) && tx.fee_details.length > 0
            ? tx.fee_details.map((f) => f.head || f.name).filter(Boolean).join(", ")
            : tx.title || tx.category || "ফি আদায়";
        return {
          _id: tx._id.toString(),
          receipt_no: tx.receipt_no || tx.voucherNo || `TX-${tx._id.toString().slice(-5).toUpperCase()}`,
          student_id: st?._id || "",
          student_name: st?.name || tx.student_name || tx.title || "সাধারণ আয়",
          class_name: st?.class_name || tx.category || "-",
          fee_heads: heads,
          date: tx.date || tx.created_at,
          amount: Number(tx.amount || 0),
          payment_method: tx.payment_method || "Cash",
          status: Number(tx.remaining_due || 0) > 0 ? "আংশিক" : "পরিশোধিত",
        };
      });

    const todayStart = new Date(todayKey);
    const upcomingExams = exams
      .filter((ex) => {
        if (ex.status === "Cancelled" || ex.status === "Completed") return false;
        if (!ex.end_date) return true;
        return new Date(ex.end_date) >= todayStart;
      })
      .slice(0, 5)
      .map((ex) => ({
        _id: ex._id.toString(),
        title: examNameMap.get(String(ex.exam_name_id || "")) || "পরীক্ষা",
        className: classMap.get(String(ex.class_id || ""))?.name || "সকল শ্রেণি",
        academicYear: ex.academic_year || String(currentYear),
        startDate: ex.start_date,
        endDate: ex.end_date,
        status: ex.status || "Scheduled",
      }));

    const adminEventsNotices = await getPanelNoticeFeed(db, {
      madrasaId: req.user.madrasa_id,
      role: req.user.role || "admin",
      limit: 5,
    });

    const notices = [
      ...adminEventsNotices.map((item) => ({
        id: item.id,
        title: item.title,
        date: item.date || item.created_at,
        type: item.kind === "notice" ? "বিজ্ঞপ্তি" : "ইভেন্ট",
        kind: item.kind,
        priority: item.priority,
        summary: item.summary,
      })),
      ...exams
        .filter((ex) => ex.status === "Ongoing" || ex.status === "Scheduled")
        .slice(0, 3)
        .map((ex) => ({
          id: `exam-${ex._id.toString()}`,
          title: `${examNameMap.get(String(ex.exam_name_id || "")) || "পরীক্ষা"} (${classMap.get(String(ex.class_id || ""))?.name || "সকল"})`,
          date: ex.start_date || ex.created_at,
          type: "একাডেমিক",
          priority: ex.status === "Ongoing" ? "high" : "medium",
        })),
      ...smsLogs.slice(0, 3).map((log) => ({
        id: `sms-${log._id.toString()}`,
        title: log.title || log.message?.slice(0, 48) || "মাদ্রাসা বিজ্ঞপ্তি",
        date: log.created_at || new Date(),
        type: "বিজ্ঞপ্তি",
        priority: "medium",
      })),
    ].slice(0, 6);

    // Live activity feed merged chronologically
    const rawLogs = [];
    for (const tx of transactions.slice(0, 6)) {
      const st =
        studentById.get(String(tx.reference_id || "")) ||
        studentByCode.get(String(tx.student_id || "")) ||
        null;
      const isIncome = tx.type === "Income";
      rawLogs.push({
        id: `tx-${tx._id.toString()}`,
        kind: isIncome ? (tx.category === "Fee" ? "fee" : "income") : "expense",
        title: isIncome
          ? tx.category === "Fee"
            ? `ফি আদায় — ${st?.name || tx.student_name || "শিক্ষার্থী"}`
            : `আয় — ${tx.title || tx.category || "সাধারণ"}`
          : `খরচ — ${tx.title || tx.category || "সাধারণ"}`,
        amount: Number(tx.amount || 0),
        meta: tx.payment_method || "Cash",
        timestamp: new Date(tx.created_at || tx.date || 0).getTime() || 0,
      });
    }
    for (const st of activeStudents.slice(0, 4)) {
      rawLogs.push({
        id: `adm-${st._id}`,
        kind: "admission",
        title: `নতুন ভর্তি — ${st.name} (${st.class_name})`,
        meta: st.student_code,
        timestamp: new Date(st.created_at || st.admissionDate || 0).getTime() || 0,
      });
    }
    for (const don of donations.slice(0, 3)) {
      rawLogs.push({
        id: `don-${don._id.toString()}`,
        kind: "donation",
        title: `দান/অনুদান — ${don.donorName || "দাতা"}`,
        amount: Number(don.amount || 0),
        meta: don.type || "general",
        timestamp: new Date(don.created_at || don.date || 0).getTime() || 0,
      });
    }
    for (const sal of salaryRecords.slice(0, 3)) {
      rawLogs.push({
        id: `sal-${sal._id.toString()}`,
        kind: "salary",
        title: `বেতন প্রদান — ${sal.month}/${sal.year}`,
        amount: Number(sal.paid_amount || 0),
        meta: sal.status || "paid",
        timestamp: new Date(sal.updated_at || sal.last_payment_date || sal.created_at || 0).getTime() || 0,
      });
    }

    const recentLogs = rawLogs
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 6);

    const netBalance = totalIncome - totalExpense;
    const expenseRatio = totalIncome > 0 ? Math.min(100, Math.round((totalExpense / totalIncome) * 100)) : 0;

    res.status(200).json({
      success: true,
      data: {
        meta: {
          selectedYear,
          availableYears: Array.from(availableYearsSet).sort((a, b) => b - a),
          todayKey,
          currentMonthName: MONTH_NAMES_BN[currentMonthIndex],
          pendingOnlineAdmissions,
        },
        hero: {
          todayIncome,
          todayExpense,
          currentBalance,
          netBalance,
          collectionRate,
          thisMonthIncome,
          thisMonthExpense,
        },
        financial: {
          kpis: {
            totalCollection: totalIncome,
            thisMonthIncome,
            incomeChangePercent: calcPercentChange(thisMonthIncome, prevMonthIncome),
            totalExpense,
            thisMonthExpense,
            expenseChangePercent: calcPercentChange(thisMonthExpense, prevMonthExpense),
            totalDue,
            dueStudentsCount,
            collectionRate,
            netBalance,
          },
          monthlyIncomeExpense: monthlyChart,
          yearlySummary: {
            yearTotalIncome,
            yearTotalExpense,
            yearNetBalance,
            peakIncomeMonth: peakIncomeMonth?.month || "-",
            peakIncomeAmount: peakIncomeMonth?.income || 0,
            peakExpenseMonth: peakExpenseMonth?.month || "-",
            peakExpenseAmount: peakExpenseMonth?.expense || 0,
            avgMonthlyNet,
          },
          accounts: accounts.map((a) => ({
            _id: a._id.toString(),
            name: a.name,
            type: a.type,
            balance: Number(a.balance || 0),
          })),
          accountSummary: {
            totalIncome,
            totalExpense,
            totalDue,
            currentBalance,
            expenseRatio,
          },
          classFeeCollection: Array.from(classFeeMap.values()),
          dueSummary: {
            totalDue,
            tuitionDue: totalTuitionDue,
            boardingDue: totalBoardingDue,
            transportDue: totalTransportDue,
            dueStudentsCount,
            avgDuePerStudent,
            collectionRate,
          },
        },
        academic: {
          kpis: {
            totalStudents: totalActiveStudents,
            inactiveStudents: inactiveStudentsCount,
            boardingStudents: boardingStudentMap.size,
            presentToday,
            lateToday,
            absentToday,
            leaveToday,
            markedStudentsToday,
            presentRateToday,
            absentRateToday,
            totalStaff: staffList.length,
            staffPresentToday,
            totalClasses: classes.length,
            totalSubjects: subjectsCount,
          },
          classAttendance: Array.from(classAttMap.values()).map((row) => ({
            ...row,
            rate:
              row.marked > 0
                ? Math.round((row.present / row.marked) * 100)
                : row.totalStudents > 0
                  ? 0
                  : 0,
          })),
          studentRatio: {
            total: totalActiveStudents,
            gender: {
              male: maleCount,
              female: femaleCount,
              other: otherGenderCount,
            },
            residential: {
              residential: residentialCount,
              nonResidential: nonResidentialCount,
              lillah: lillahCount,
            },
          },
        },
        duesAnalytics: {
          monthlyDueTrend,
          topDues: dueStudentRows.slice(0, 6),
        },
        activity: {
          recentAdmissions,
          recentPayments,
          upcomingExams,
          notices,
          recentLogs,
        },
      },
    });
  } catch (error) {
    console.error("Mohtamim Dashboard Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = { getMohtamimDashboard };
