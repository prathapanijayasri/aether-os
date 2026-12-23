import { useState } from "react";
import { useAuth } from "@clerk/react";
import {
  X,
  HelpCircle,
  Trophy,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";
import type { Quiz } from "../lib/itemsApi";
import { submitQuizAttempt } from "../lib/itemsApi";
import ModalFrame from "./ModalFrame";

interface Props {
  quiz: Quiz;
  onClose: () => void;
}

export default function QuizModal({ quiz, onClose }: Props) {
  const { getToken } = useAuth();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [isCompleted, setIsCompleted] = useState(false);
  const [score, setScore] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const questions = quiz.questions || [];
  const currentQuestion = questions[currentIndex];

  const handleSelect = (index: number) => {
    if (answers[currentIndex] !== undefined) return;
    setSelectedOption(index);
  };

  const handleConfirmAnswer = () => {
    if (selectedOption === null) return;
    setAnswers((prev) => ({ ...prev, [currentIndex]: selectedOption }));
  };

  const handlePrev = () => {
    if (currentIndex <= 0) return;
    const prevIdx = currentIndex - 1;
    setCurrentIndex(prevIdx);
    setSelectedOption(answers[prevIdx] ?? null);
  };

  const persistAttempt = async (finalScore: number) => {
    try {
      setIsSaving(true);
      setSaveError(null);
      const freshToken = await getToken();
      if (!freshToken) {
        throw new Error("Session expired. Please sign in to save your score.");
      }
      await submitQuizAttempt(freshToken, quiz._id, finalScore, questions.length);
    } catch (err: any) {
      setSaveError(
        err?.response?.data?.error || err?.message || "Could not save your quiz score."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleNext = async () => {
    if (currentIndex + 1 < questions.length) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      setSelectedOption(answers[nextIdx] ?? null);
    } else {
      let finalScore = 0;
      questions.forEach((q, idx) => {
        if (answers[idx] === q.correctAnswer) finalScore++;
      });
      setScore(finalScore);
      setIsCompleted(true);
      await persistAttempt(finalScore);
    }
  };

  const handleRestart = () => {
    setCurrentIndex(0);
    setSelectedOption(null);
    setAnswers({});
    setIsCompleted(false);
    setScore(0);
    setSaveError(null);
  };

  const lockedAnswer = answers[currentIndex];
  const isAnswered = lockedAnswer !== undefined;

  return (
    <ModalFrame onClose={onClose} ariaLabel={`Quiz: ${quiz.title}`} maxWidthClass="max-w-2xl">
      <div className="bg-[#12141a] border border-white/10 rounded-2xl w-full p-4 sm:p-6 shadow-2xl flex flex-col gap-4 sm:gap-6 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-indigo-600/10 border border-indigo-500/20 text-indigo-400 flex-shrink-0">
              <HelpCircle className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm sm:text-lg text-white truncate">{quiz.title}</h2>
              <p className="text-xs text-gray-400">
                {questions.length > 0
                  ? `Question ${currentIndex + 1} of ${questions.length}`
                  : "Empty quiz"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quiz"
            className="p-1.5 sm:p-2 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer flex-shrink-0"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {questions.length === 0 ? (
          <p className="text-center text-gray-400 py-8 text-sm">
            No questions were generated for this quiz.
          </p>
        ) : !isCompleted && currentQuestion ? (
          <div className="flex flex-col gap-4 sm:gap-6">
            <div>
              <h3 className="text-sm sm:text-lg font-medium text-white mb-3 sm:mb-4 break-words">
                {currentIndex + 1}. {currentQuestion.question}
              </h3>

              <div className="flex flex-col gap-2.5 sm:gap-3">
                {currentQuestion.options.map((option, optIdx) => {
                  let optStyle = "bg-white/5 border-white/10 text-gray-200 hover:border-white/25";
                  if (isAnswered) {
                    if (optIdx === currentQuestion.correctAnswer) {
                      optStyle = "bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-medium";
                    } else if (optIdx === lockedAnswer) {
                      optStyle = "bg-rose-500/15 border-rose-500/40 text-rose-300";
                    }
                  } else if (selectedOption === optIdx) {
                    optStyle = "bg-indigo-600/20 border-indigo-500/50 text-indigo-100 font-medium";
                  }

                  return (
                    <button
                      type="button"
                      key={optIdx}
                      disabled={isAnswered}
                      onClick={() => handleSelect(optIdx)}
                      className={`w-full p-3 sm:p-4 rounded-xl border text-left text-xs sm:text-sm transition-all flex items-center justify-between gap-2 cursor-pointer disabled:cursor-default ${optStyle}`}
                    >
                      <span className="break-words min-w-0 flex-1">{option}</span>
                      {isAnswered && optIdx === currentQuestion.correctAnswer && (
                        <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 flex-shrink-0" />
                      )}
                      {isAnswered && optIdx === lockedAnswer && optIdx !== currentQuestion.correctAnswer && (
                        <XCircle className="w-4 h-4 sm:w-5 sm:h-5 text-rose-400 flex-shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {isAnswered && (
              <div className="p-3 sm:p-4 rounded-xl bg-violet-950/20 border border-violet-500/30 text-xs text-violet-200 leading-relaxed break-words">
                <span className="font-semibold block mb-1">Explanation</span>
                {currentQuestion.explanation}
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-white/5">
              <div className="flex items-center justify-between sm:justify-start gap-3">
                <button
                  type="button"
                  onClick={handlePrev}
                  disabled={currentIndex === 0}
                  aria-label="Previous question"
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-xs text-gray-400 font-mono">
                  Score:{" "}
                  {Object.entries(answers).filter(
                    ([idx, ans]) => questions[+idx]?.correctAnswer === ans
                  ).length}{" "}
                  / {questions.length}
                </span>
              </div>

              {!isAnswered ? (
                <button
                  type="button"
                  disabled={selectedOption === null}
                  onClick={handleConfirmAnswer}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-medium text-xs sm:text-sm transition-colors cursor-pointer text-center"
                >
                  Confirm Answer
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleNext}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-medium text-xs sm:text-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {currentIndex + 1 === questions.length ? "Finish Quiz" : "Next Question"}{" "}
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="py-6 sm:py-8 flex flex-col items-center justify-center text-center gap-4 sm:gap-5">
            <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
              <Trophy className="w-10 h-10 sm:w-12 sm:h-12" />
            </div>
            <div>
              <h3 className="text-xl sm:text-2xl font-bold text-white mb-1.5">Quiz Completed</h3>
              <p className="text-gray-400 text-xs sm:text-sm">
                You scored <span className="text-white font-semibold">{score}</span> out of{" "}
                <span className="text-white font-semibold">{questions.length}</span> (
                {Math.round((score / questions.length) * 100)}%)
              </p>
              {isSaving && (
                <p className="text-[11px] text-gray-400 mt-1">Saving attempt...</p>
              )}
            </div>

            {saveError && (
              <div
                role="alert"
                className="w-full max-w-md flex items-center justify-between gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300"
              >
                <span className="flex items-center gap-1.5 text-left">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  {saveError}
                </span>
                <button
                  type="button"
                  onClick={() => persistAttempt(score)}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-white font-semibold cursor-pointer flex-shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleRestart}
                className="px-4 sm:px-5 py-2 sm:py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-medium text-xs sm:text-sm transition-colors flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> Retake Quiz
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 sm:py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-medium text-xs sm:text-sm transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalFrame>
  );
}
