const express = require('express');
const { protectOwner } = require('../middleware/authMiddleware');
const {
  emptyTrash,
  getTrash,
  permanentDelete,
  permanentDeleteMany,
  restoreTrashItem
} = require('../controllers/trashController');

const router = express.Router();

router.use(protectOwner, (req, res, next) => {
  if (!req.owner || req.owner.role !== 'owner' || !req.tenantId) {
    return res.status(403).json({
      success: false,
      message: 'An authenticated business owner is required.'
    });
  }
  return next();
});

router.get('/trash', getTrash);
router.post('/trash/:id/restore', restoreTrashItem);
router.delete('/trash/:id', permanentDelete);
router.post('/trash/permanent-delete', permanentDeleteMany);
router.post('/trash/empty', emptyTrash);

module.exports = router;
