const mongoose = require("mongoose");

const orderCounterSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    dateKey: {
      type: String,
      required: true,
      match: /^\d{8}$/,
    },
    sequence: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("OrderCounter", orderCounterSchema);
