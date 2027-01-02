import mongoose from 'mongoose';

export const TEMPLATE_CATEGORIES = [
  'brainstorming',
  'project-management',
  'agile-scrum',
  'flowcharts',
  'mind-mapping',
  'ux-ui',
  'wireframing',
  'business-strategy',
  'education',
  'team-collaboration',
  'personal-planning',
];

const templateElementSchema = new mongoose.Schema(
  {
    elementId: { type: String, required: true, trim: true },
    type: { type: String, required: true, trim: true },
    // Full canvas element payload (position, size, colour, text, shape, path...).
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    zIndex: { type: Number, default: 0 },
  },
  { _id: false }
);

const templateSchema = new mongoose.Schema(
  {
    // Unique key for Boardly-provided (system) templates.
    slug: { type: String, unique: true, sparse: true, trim: true },
    name: {
      type: String,
      required: [true, 'Template name is required'],
      trim: true,
      maxlength: 80,
    },
    description: { type: String, default: '', trim: true, maxlength: 600 },
    category: {
      type: String,
      enum: TEMPLATE_CATEGORIES,
      default: 'brainstorming',
    },
    keywords: [{ type: String, trim: true }],
    // Optional uploaded thumbnail (image data URL or URL). Empty = live canvas preview.
    thumbnail: { type: String, default: '' },
    background: { type: String, default: '#ffffff' },
    gridType: {
      type: String,
      enum: ['dots', 'lines', 'cross', 'none'],
      default: 'dots',
    },
    elements: [templateElementSchema],
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    // Boardly-provided templates. Visible to everyone and never editable or deletable.
    isSystem: { type: Boolean, default: false, index: true },
    featured: { type: Boolean, default: false },
    popular: { type: Boolean, default: false },
    usageCount: { type: Number, default: 0 },
    // Users this personal template is explicitly shared with. Empty by default.
    sharedWith: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    sourceBoard: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

templateSchema.virtual('id').get(function () {
  return this._id ? this._id.toString() : undefined;
});

templateSchema.index({ isSystem: 1, category: 1 });
templateSchema.index({ owner: 1, updatedAt: -1 });
templateSchema.index({ sharedWith: 1 });

export const Template = mongoose.model('Template', templateSchema);
export default Template;
