import { Schema, model, models } from "mongoose";

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product" },
    name: { type: String, required: true },
    image: { type: String, default: "" },
    platform: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    unitSalePrice: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    reservationId: { type: Schema.Types.ObjectId, ref: "InventoryReservation" },
    reservationReference: String,
    // Campos legados de encomendas a fornecedores.
    unitCostPrice: { type: Number, min: 0 },
    supplier: String,
    supplierProductId: String,
    supplierOfferId: { type: String },

    // Apenas para leitura de documentos antigos. O inventário próprio usa referências.
    keys: {
      type: [
        {
          value: { type: String, required: true },
          revealedAt: { type: Date, default: null },
        },
      ],
      default: undefined,
      select: false,
    },

    // Estado da compra ao fornecedor, por linha
    fulfillment: {
      status: {
        type: String,
        enum: ["pending", "processing", "completed", "failed"],
        default: "pending",
      },
      ref: { type: Schema.Types.Mixed, default: null },
      purchaseAttemptedAt: { type: Date, default: null },
      error: { type: String, default: null },
    },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    email: { type: String, required: true },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items: unknown[]) => items.length > 0,
        message: "A encomenda precisa de ter pelo menos um item.",
      },
    },
    currency: { type: String, required: true, uppercase: true, default: "EUR" },
    subtotal: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    total: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    attemptId: String,
    checkoutExpiresAt: Date,
    stripeStatus: String,
    paymentAttemptFailed: Boolean,
    paymentLock: String,
    paymentLockUntil: Date,

    paymentStatus: {
      type: String,
      enum: ["pending", "processing", "paid", "failed", "refunded", "canceled"],
      default: "pending",
      index: true,
    },
    fulfillmentStatus: {
      type: String,
      enum: ["pending", "processing", "completed", "failed"],
      default: "pending",
      index: true,
    },

    stripePaymentIntentId: { type: String, unique: true, sparse: true },

    // Bloqueio enquanto um worker processa a encomenda
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);

orderSchema.index({ paymentStatus: 1, fulfillmentStatus: 1, lockedUntil: 1 });
orderSchema.index({ attemptId: 1 }, { unique: true, sparse: true });
orderSchema.index({ userId: 1, paymentStatus: 1, checkoutExpiresAt: 1 });

orderSchema.index({ "items.productId": 1, checkoutExpiresAt: 1 });

export const OrderModel = models.Order ?? model("Order", orderSchema);
