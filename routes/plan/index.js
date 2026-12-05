const router = require("express").Router();
const plansController = require("../super-admin/v1/plans.controller");

// Public route for subscription plans on Home & Packages pages
router.get("/", plansController.getPublicPlans);

module.exports = router;
