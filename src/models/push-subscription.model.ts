import { Schema, model, Document, Types } from 'mongoose';
import { ROLES, UserRole } from '../common/constants/roles.constant';

export interface IPushSubscription {
  user_id: Types.ObjectId;
  user_role: UserRole;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  user_agent?: string;
  updated_at: Date;
}

export interface IPushSubscriptionDocument extends IPushSubscription, Document<Types.ObjectId> {}

const PushSubscriptionSchema = new Schema<IPushSubscriptionDocument>(
  {
    user_id: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    user_role: {
      type: String,
      enum: Object.values(ROLES),
      required: true
    },
    endpoint: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    keys: {
      p256dh: {
        type: String,
        required: true,
        trim: true
      },
      auth: {
        type: String,
        required: true,
        trim: true
      }
    },
    user_agent: {
      type: String,
      default: '',
      trim: true
    },
    updated_at: {
      type: Date,
      default: Date.now,
      expires: 7776000 // 90-day rolling TTL to auto-prune abandoned devices
    }
  },
  {
    versionKey: false,
    timestamps: false
  }
);

PushSubscriptionSchema.index({ user_id: 1, updated_at: -1 });

export const PushSubscriptionModel = model<IPushSubscriptionDocument>(
  'PushSubscription',
  PushSubscriptionSchema
);
