const mongoose = require('mongoose');

const taskSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  status: {
    type: String,
    enum: ['Todo', 'In Progress', 'Review', 'Done'],
    default: 'Todo'
  },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Critical'],
    default: 'Medium'
  },
  project_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  assignee: { type: String, default: 'Unassigned' },
  due_date: { type: Date },
  created_at: { type: Date, default: Date.now }
});

// Compound Index for O(log n) filtered queries by project, status, and priority
taskSchema.index({ project_id: 1, status: 1, priority: 1 });

module.exports = mongoose.model('Task', taskSchema);
