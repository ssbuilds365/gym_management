const MembershipPlan = require('../models/MembershipPlan');
const MemberMembership = require('../models/MemberMembership');
const mongoose = require('mongoose');
const { createTrashRecord } = require('../services/trashService');

// CREATE MEMBERSHIP PLAN
const createPlan = async (req, res) => {
  try {
    const { planName, duration, durationType, price, description, benefits } = req.body;

    if (!planName || !duration || price === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Plan name, duration and price are required'
      });
    }

    const plan = await MembershipPlan.create({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      createdBy: req.owner._id,
      planName,
      duration,
      durationType: durationType || 'Months',
      price,
      description: description || '',
      benefits: Array.isArray(benefits) ? benefits : []
    });

    res.status(201).json({
      success: true,
      message: 'Membership plan created successfully',
      plan
    });
  } catch (error) {
    console.error('Create Plan Error:', error);
    res.status(500).json({
      success: false,
      message: 'Unable to create membership plan'
    });
  }
};

// GET ALL MEMBERSHIP PLANS
const getAllPlans = async (req, res) => {
  try {
    const plans = await MembershipPlan.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      total: plans.length,
      plans
    });
  } catch (error) {
    console.error('Get Plans Error:', error);
    res.status(500).json({
      success: false,
      message: 'Unable to fetch membership plans'
    });
  }
};

// UPDATE MEMBERSHIP PLAN
const updatePlan = async (req, res) => {
  try {
    const allowedFields = [
      'planName',
      'duration',
      'durationType',
      'price',
      'description',
      'benefits',
      'status'
    ];

    const updates = {};

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    });

    const plan = await MembershipPlan.findOneAndUpdate(
      {
        _id: req.params.id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        deletedAt: null
      },
      updates,
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Membership plan not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Membership plan updated successfully',
      plan
    });
  } catch (error) {
    console.error('Update Plan Error:', error);
    res.status(500).json({
      success: false,
      message: 'Unable to update membership plan'
    });
  }
};

// DELETE MEMBERSHIP PLAN
const deletePlan = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid membership plan ID' });
  }
  const session = await mongoose.startSession();
  try {
    let trashItem;
    await session.withTransaction(async () => {
      const plan = await MembershipPlan.findOne({
        _id: req.params.id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        deletedAt: null
      }).session(session);
      if (!plan) {
        const error = new Error('Membership plan not found');
        error.status = 404;
        throw error;
      }
      const hasHistory = await MemberMembership.exists({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        planId: plan._id
      }).session(session);
      const previousStatus = plan.status;
      plan.status = 'Inactive';
      plan.deletedAt = new Date();
      await plan.save({ session });
      trashItem = await createTrashRecord({
        req,
        modelName: 'MembershipPlan',
        record: plan,
        recordName: plan.planName,
        restoreMode: 'soft',
        restoreData: { status: previousStatus },
        permanentDeleteAllowed: !hasHistory,
        permanentDeleteRestriction: hasHistory
          ? 'Membership plans referenced by membership history must be retained.'
          : '',
        reason: req.body?.reason,
        session
      });
    });
    return res.status(200).json({
      success: true,
      message: 'Membership plan moved to the Recycle Bin.',
      trashItemId: trashItem?._id
    });
  } catch (error) {
    console.error('Delete Plan Error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to move membership plan to the Recycle Bin'
    });
  } finally {
    await session.endSession();
  }
};

module.exports = {
  createPlan,
  getAllPlans,
  updatePlan,
  deletePlan
};