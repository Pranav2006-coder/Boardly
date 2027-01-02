import mongoose from 'mongoose';

const historyPatchSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      trim: true,
    },
    before: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    after: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { _id: false }
);

const historyEntrySchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      trim: true,
    },
    label: {
      type: String,
      default: 'Canvas change',
      trim: true,
    },
    timestamp: {
      type: Number,
      default: () => Date.now(),
    },
    patches: {
      type: [historyPatchSchema],
      default: [],
    },
  },
  { _id: false }
);

// One history document per board and user. Each user keeps their own undo/redo
// stacks, so collaborators never overwrite each other's history.
const boardHistorySchema = new mongoose.Schema(
  {
    boardId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    undo: {
      type: [historyEntrySchema],
      default: [],
    },
    redo: {
      type: [historyEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

boardHistorySchema.index({ boardId: 1, userId: 1 }, { unique: true });

export const BoardHistory = mongoose.model('BoardHistory', boardHistorySchema);
export default BoardHistory;
