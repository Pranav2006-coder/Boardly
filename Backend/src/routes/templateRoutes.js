import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  duplicateTemplate,
  deleteTemplate,
  starTemplate,
  shareTemplate,
  unshareTemplate,
  useTemplate,
  applyTemplateToBoard,
} from '../controllers/templateController.js';

const router = express.Router();

// All template routes require an authenticated Boardly user.
router.get('/', requireAuth, listTemplates);
router.post('/', requireAuth, createTemplate);

router.get('/:id', requireAuth, getTemplate);
router.patch('/:id', requireAuth, updateTemplate);
router.delete('/:id', requireAuth, deleteTemplate);

router.post('/:id/duplicate', requireAuth, duplicateTemplate);
router.post('/:id/use', requireAuth, useTemplate);
router.post('/:id/apply', requireAuth, applyTemplateToBoard);
router.patch('/:id/star', requireAuth, starTemplate);
router.post('/:id/share', requireAuth, shareTemplate);
router.delete('/:id/share', requireAuth, unshareTemplate);

export default router;
