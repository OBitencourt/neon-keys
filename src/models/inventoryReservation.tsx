import { Schema, model, models } from "mongoose";

const inventoryReservationSchema = new Schema(
  {
    source: {
      type: String,
      enum: ["neonkeys", "eneba"],
      required: true,
    },

    // Identificador estável do item/pedido na plataforma
    referenceId: {
      type: String,
      required: true,
      trim: true,
    },

    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },

    // Impede a expiração local enquanto o pagamento puder ser confirmado.
    enebaGroup: String,
    paymentOrderId: { type: Schema.Types.ObjectId, ref: "Order" },

    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },

    // IDs das chaves associadas à reserva
    keyIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "ProductKey",
      },
    ],

    status: {
      type: String,
      enum: ["reserved", "delivered", "released"],
      default: "reserved",
      index: true,
    },

    // O prazo Stripe pertence à encomenda e nunca ativa a expiração genérica.
    expiresAt: {
      type: Date,
      required: function (this: { paymentOrderId?: unknown }) {
        return !this.paymentOrderId;
      },
    },

    deliveredAt: {
      type: Date,
      default: null,
    },

    releasedAt: {
      type: Date,
      default: null,
    },

    // Opcional para manter a compatibilidade com libertações anteriores.
    releaseReason: {
      type: String,
      enum: ["expired", "cancelled"],
    },
  },
  {
    timestamps: true,
  },
);

// O mesmo pedido não pode gerar duas reservas distintas.
inventoryReservationSchema.index(
  {
    source: 1,
    referenceId: 1,
  },
  {
    unique: true,
  },
);

inventoryReservationSchema.index({
  status: 1,
  expiresAt: 1,
});

export const InventoryReservationModel =
  models.InventoryReservation ??
  model("InventoryReservation", inventoryReservationSchema);
