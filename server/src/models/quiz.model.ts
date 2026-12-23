import mongoose, { Document, Schema } from "mongoose";

export interface IQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
}

export interface IQuizAttempt {
  score: number;
  total: number;
  date: Date;
}

export interface IQuiz extends Document {
  userId: string;
  itemId?: mongoose.Types.ObjectId;
  title: string;
  questions: IQuizQuestion[];
  attempts: IQuizAttempt[];
  createdAt: Date;
  updatedAt: Date;
}

const QuizQuestionSchema = new Schema<IQuizQuestion>({
  id: { type: String, required: true },
  question: { type: String, required: true },
  options: [{ type: String, required: true }],
  correctAnswer: { type: Number, required: true },
  explanation: { type: String, required: true },
});

const QuizAttemptSchema = new Schema<IQuizAttempt>({
  score: { type: Number, required: true },
  total: { type: Number, required: true },
  date: { type: Date, default: Date.now },
});

const QuizSchema = new Schema<IQuiz>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    itemId: {
      type: Schema.Types.ObjectId,
      ref: "Item",
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    questions: [QuizQuestionSchema],
    attempts: [QuizAttemptSchema],
  },
  {
    timestamps: true,
  }
);

QuizSchema.index({ userId: 1, createdAt: -1 });

const Quiz = mongoose.models.Quiz || mongoose.model<IQuiz>("Quiz", QuizSchema);

export default Quiz;
