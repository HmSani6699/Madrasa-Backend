const router = require("express").Router();
const root = process.cwd();
const { ObjectId } = require("mongodb");

const authMiddleware = require(`${root}/middleware/authenticate`);
const tenantMiddleware = require(`${root}/middleware/tenantMiddleware`);
const rbacMiddleware = require(`${root}/middleware/rbacMiddleware`);
const mongoConnect = require(`${root}/services/mongo-connect`);
const { getMohtamimDashboard } = require("./mohtamimDashboard");

const getMadrasaFilter = (madrasaId) => {
  if (!madrasaId) return madrasaId;
  return ObjectId.isValid(madrasaId)
    ? { $in: [madrasaId.toString(), new ObjectId(madrasaId)] }
    : madrasaId;
};

const getFinancialOverview = async (req, res) => {
  try {
    const { db } = await mongoConnect();
    const madrasaFilter = getMadrasaFilter(req.user.madrasa_id);

    const [
      transactions,
      bazarItems,
      accounts,
      students,
      studentFees,
      boardingBills,
      transportBills,
    ] = await Promise.all([
      db
        .collection("transactions")
        .find(
          {
            madrasa_id: madrasaFilter,
            status: { $ne: "Voided" },
            is_voided: { $ne: true },
            type: { $in: ["Income", "Expense"] },
          },
          { projection: { type: 1, amount: 1 } }
        )
        .toArray(),
      db
        .collection("boarding_bazar")
        .find({ madrasa_id: madrasaFilter }, { projection: { total_cost: 1 } })
        .toArray(),
      db
        .collection("accounts")
        .find({ madrasa_id: madrasaFilter }, { projection: { balance: 1 } })
        .toArray(),
      db
        .collection("students")
        .find({ madrasa_id: madrasaFilter }, { projection: { pendingDue: 1 } })
        .toArray(),
      db
        .collection("student_fees")
        .find(
          { madrasa_id: madrasaFilter, status: { $in: ["Unpaid", "Partial"] } },
          { projection: { student_id: 1, amount: 1, discount: 1, paid_amount: 1 } }
        )
        .toArray(),
      db
        .collection("boarding_bills")
        .find(
          { madrasa_id: madrasaFilter, status: { $in: ["Unpaid", "Partial"] } },
          { projection: { due_amount: 1 } }
        )
        .toArray(),
      db
        .collection("transport_bills")
        .find(
          { madrasa_id: madrasaFilter, status: { $in: ["Unpaid", "Partial"] } },
          { projection: { due_amount: 1 } }
        )
        .toArray(),
    ]);

    let totalIncome = 0;
    let txExpense = 0;
    for (const tx of transactions) {
      const amount = Number(tx.amount || 0);
      if (tx.type === "Income") totalIncome += amount;
      else if (tx.type === "Expense") txExpense += amount;
    }

    const bazarExpense = bazarItems.reduce(
      (sum, item) => sum + Number(item.total_cost || 0),
      0
    );
    const totalExpense = txExpense + bazarExpense;

    const currentBalance = accounts.reduce(
      (sum, acc) => sum + Number(acc.balance || 0),
      0
    );

    const invoiceDueMap = new Map();
    for (const sf of studentFees) {
      const sid = String(sf.student_id || "");
      const due = Math.max(
        0,
        Number(sf.amount || 0) - Number(sf.discount || 0) - Number(sf.paid_amount || 0)
      );
      invoiceDueMap.set(sid, (invoiceDueMap.get(sid) || 0) + due);
    }

    let tuitionDue = 0;
    for (const st of students) {
      const sid = st._id.toString();
      if (st.pendingDue !== undefined) {
        tuitionDue += Math.max(0, Number(st.pendingDue || 0));
      } else {
        tuitionDue += invoiceDueMap.get(sid) || 0;
      }
    }

    const boardingDue = boardingBills.reduce(
      (sum, bill) => sum + Math.max(0, Number(bill.due_amount || 0)),
      0
    );
    const transportDue = transportBills.reduce(
      (sum, bill) => sum + Math.max(0, Number(bill.due_amount || 0)),
      0
    );

    const dueAmount = tuitionDue + boardingDue + transportDue;

    res.status(200).json({
      success: true,
      data: {
        totalAmount: totalIncome,
        totalIncome,
        totalExpense,
        dueAmount,
        currentBalance,
        netBalance: totalIncome - totalExpense,
      },
    });
  } catch (error) {
    console.error("Financial Overview Error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

router.use(authMiddleware);
router.use(tenantMiddleware);

router.get(
  "/finance/overview",
  rbacMiddleware(["admin", "mohtamim", "accountant", "talimat", "super_admin"]),
  getFinancialOverview
);

router.get(
  "/finance/mohtamim-dashboard",
  rbacMiddleware(["admin", "mohtamim", "accountant", "talimat", "super_admin"]),
  getMohtamimDashboard
);

module.exports = router;
