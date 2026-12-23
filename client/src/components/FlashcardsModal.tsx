import { useState } from "react";
import { X, ChevronLeft, ChevronRight, HelpCircle, RotateCw, Sparkles, CheckCircle2 } from "lucide-react";
import type { FlashcardSet } from "../lib/itemsApi";
import ModalFrame from "./ModalFrame";

interface Props {
  set: FlashcardSet;
  onClose: () => void;
}

export default function FlashcardsModal({ set, onClose }: Props) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [masteredCards, setMasteredCards] = useState<Set<number>>(new Set());

  const cards = set.cards || [];
  const currentCard = cards[currentIndex];

  const handleNext = () => {
    if (cards.length === 0) return;
    setIsFlipped(false);
    setShowHint(false);
    setCurrentIndex((prev) => (prev + 1) % cards.length);
  };

  const handlePrev = () => {
    if (cards.length === 0) return;
    setIsFlipped(false);
    setShowHint(false);
    setCurrentIndex((prev) => (prev - 1 + cards.length) % cards.length);
  };

  const toggleMastery = (index: number) => {
    setMasteredCards((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const isMastered = masteredCards.has(currentIndex);

  return (
    <ModalFrame onClose={onClose} ariaLabel={`Flashcards: ${set.title}`} maxWidthClass="max-w-2xl">
      <div className="bg-[#12141a] border border-white/10 rounded-2xl w-full p-4 sm:p-6 shadow-2xl flex flex-col gap-4 sm:gap-6 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-violet-600/10 border border-violet-500/20 text-violet-400 flex-shrink-0">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm sm:text-lg text-white truncate">{set.title}</h2>
              <p className="text-xs text-gray-400">
                {cards.length > 0
                  ? `Card ${currentIndex + 1} of ${cards.length} • ${masteredCards.size} Reviewed (this session)`
                  : "Empty flashcard set"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flashcards"
            className="p-1.5 sm:p-2 text-gray-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer flex-shrink-0"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {currentCard ? (
          <div className="flex flex-col gap-3 sm:gap-4">
            <div
              role="button"
              tabIndex={0}
              aria-label={isFlipped ? "Showing answer. Press Enter or Space to show question." : "Showing question. Press Enter or Space to reveal answer."}
              onClick={() => setIsFlipped((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setIsFlipped((prev) => !prev);
                }
              }}
              className={`min-h-[200px] sm:min-h-[260px] p-4 sm:p-8 rounded-xl border transition-all duration-200 cursor-pointer flex flex-col justify-between relative group ${
                isFlipped
                  ? "bg-violet-950/20 border-violet-500/40 text-violet-100 shadow-lg shadow-violet-950/30"
                  : "bg-white/5 border-white/10 hover:border-white/20 text-white"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-gray-400 gap-2">
                <span className="uppercase tracking-wider text-[10px] sm:text-xs">
                  {isFlipped ? "Answer" : "Question / Concept"}
                </span>
                <span className="flex items-center gap-1 text-violet-300 opacity-80 group-hover:opacity-100 text-[10px] sm:text-xs flex-shrink-0">
                  <RotateCw className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> Click or press Space to flip
                </span>
              </div>

              <div className="my-4 sm:my-6 text-center text-sm sm:text-lg md:text-xl font-medium leading-relaxed break-words">
                {isFlipped ? currentCard.back : currentCard.front}
              </div>

              {currentCard.hint && !isFlipped && (
                <div className="mt-2 text-xs">
                  {showHint ? (
                    <p className="text-amber-300/90 bg-amber-500/10 border border-amber-500/20 p-2.5 rounded-lg break-words">
                      Hint: {currentCard.hint}
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowHint(true);
                      }}
                      className="text-amber-300 hover:underline flex items-center gap-1 cursor-pointer text-xs"
                    >
                      <HelpCircle className="w-3.5 h-3.5" /> Show hint
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mt-1">
              <button
                type="button"
                onClick={() => toggleMastery(currentIndex)}
                className={`flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                  isMastered
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                    : "bg-white/5 border-white/10 text-gray-300 hover:text-white"
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {isMastered ? "Marked Reviewed" : "Mark Reviewed"}
              </button>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label="Previous card"
                  className="p-2 sm:p-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
                <span className="text-xs sm:text-sm font-medium text-gray-300 font-mono">
                  {currentIndex + 1} / {cards.length}
                </span>
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="Next card"
                  className="p-2 sm:p-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-center text-gray-400 py-8 text-sm">No cards found in this flashcard set.</p>
        )}
      </div>
    </ModalFrame>
  );
}
