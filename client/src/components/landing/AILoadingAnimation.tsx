import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";

interface LoadingStep {
  id: string;
  label: string;
  sublabel: string;
}

const loadingSteps: LoadingStep[] = [
  {
    id: "voice",
    label: "Initializing voice engine",
    sublabel: "Setting up AI voice synthesis"
  },
  {
    id: "brain",
    label: "Loading AI models",
    sublabel: "Preparing conversational intelligence"
  },
  {
    id: "phone",
    label: "Connecting phone systems",
    sublabel: "Establishing secure call infrastructure"
  },
  {
    id: "security",
    label: "Securing your workspace",
    sublabel: "Encrypting your data and sessions"
  },
  {
    id: "ready",
    label: "Almost ready",
    sublabel: "Preparing your personalized dashboard"
  }
];

// Relative heights per bar per "loudness" state, echoing the waveform mark in the
// Paicall logo rather than a generic spinner — same brand shape, brought to life.
const WAVEFORM_BAR_COUNT = 5;
const WAVEFORM_PEAKS = [0.35, 0.7, 1, 0.55, 0.4];

interface AILoadingAnimationProps {
  isVisible: boolean;
  onComplete: () => void;
  userName?: string;
}

export function AILoadingAnimation({ isVisible, onComplete, userName }: AILoadingAnimationProps) {
  const [currentStep, setCurrentStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<string[]>([]);
  const onCompleteRef = useRef(onComplete);
  const hasCompletedRef = useRef(false);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (!isVisible) {
      setCurrentStep(0);
      setProgress(0);
      setCompletedSteps([]);
      hasCompletedRef.current = false;
      return;
    }

    const stepDuration = 600; // ms per step
    const progressInterval = 30; // ms between progress updates
    const progressIncrement = 100 / ((stepDuration / progressInterval) * loadingSteps.length);

    const progressTimer = setInterval(() => {
      setProgress(prev => {
        const next = prev + progressIncrement;
        return next >= 100 ? 100 : next;
      });
    }, progressInterval);

    const stepTimer = setInterval(() => {
      setCurrentStep(prev => {
        if (prev < loadingSteps.length - 1) {
          setCompletedSteps(completed => [...completed, loadingSteps[prev].id]);
          return prev + 1;
        }
        return prev;
      });
    }, stepDuration);

    const completeTimer = setTimeout(() => {
      setCompletedSteps(completed => [...completed, loadingSteps[loadingSteps.length - 1].id]);
      setProgress(100);
      setTimeout(() => {
        if (!hasCompletedRef.current) {
          hasCompletedRef.current = true;
          onCompleteRef.current();
        }
      }, 400);
    }, stepDuration * loadingSteps.length);

    return () => {
      clearInterval(progressTimer);
      clearInterval(stepTimer);
      clearTimeout(completeTimer);
    };
  }, [isVisible]);

  if (!isVisible) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: prefersReducedMotion ? 0.15 : 0.3 }}
        className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden hero-app-bg text-foreground"
        data-testid="ai-loading-animation"
      >
        {/* Ambient background — two slow-drifting blurred blobs, purely decorative */}
        {!prefersReducedMotion && (
          <>
            <motion.div
              className="pointer-events-none absolute -left-32 -top-32 h-[420px] w-[420px] rounded-full bg-blue-500/10 blur-[100px]"
              animate={{ x: [0, 40, 0], y: [0, 30, 0] }}
              transition={{ duration: 14, repeat: Infinity, ease: "easeInOut" }}
            />
            <motion.div
              className="pointer-events-none absolute -bottom-32 -right-24 h-[380px] w-[380px] rounded-full bg-teal-500/10 blur-[100px]"
              animate={{ x: [0, -30, 0], y: [0, -25, 0] }}
              transition={{ duration: 16, repeat: Infinity, ease: "easeInOut" }}
            />
          </>
        )}

        <div className="relative w-full max-w-sm px-8">
          {/* Waveform mark — the brand's speech-bubble bars, alive */}
          <motion.div
            className="mb-10 flex justify-center"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5 }}
          >
            <div className="relative flex h-24 w-24 items-center justify-center rounded-[28px] bg-gradient-to-br from-blue-500 via-teal-500 to-blue-600 shadow-lg shadow-blue-500/25">
              <div className="flex items-end gap-1.5" aria-hidden="true">
                {Array.from({ length: WAVEFORM_BAR_COUNT }).map((_, i) => (
                  <motion.span
                    key={i}
                    className="w-1.5 rounded-full bg-white"
                    style={{ height: 28 }}
                    animate={
                      prefersReducedMotion
                        ? { height: 28 * WAVEFORM_PEAKS[i] }
                        : {
                            height: [
                              28 * WAVEFORM_PEAKS[i] * 0.5,
                              28 * WAVEFORM_PEAKS[i],
                              28 * WAVEFORM_PEAKS[i] * 0.5,
                            ],
                          }
                    }
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : {
                            duration: 0.9,
                            repeat: Infinity,
                            ease: "easeInOut",
                            delay: i * 0.1,
                          }
                    }
                  />
                ))}
              </div>
            </div>
          </motion.div>

          {/* Greeting */}
          {userName && (
            <motion.h2
              className="mb-2 text-center font-heading text-xl font-semibold text-white"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15 }}
              data-testid="text-loading-greeting"
            >
              Welcome, {userName}
            </motion.h2>
          )}

          {/* Current step */}
          <div className="mb-8 min-h-[44px] text-center">
            <AnimatePresence mode="wait">
              <motion.div
                key={currentStep}
                initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -6 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
              >
                <p className="font-heading text-base font-medium text-slate-100">
                  {loadingSteps[currentStep]?.label}
                </p>
                <p className="mt-0.5 text-sm text-slate-400">
                  {loadingSteps[currentStep]?.sublabel}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Segmented progress — one segment per step, fills as it completes */}
          <div className="flex gap-1.5" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
            {loadingSteps.map((step, index) => {
              const isCompleted = completedSteps.includes(step.id);
              const isCurrent = index === currentStep && !isCompleted;
              return (
                <div key={step.id} className="h-1 flex-1 overflow-hidden rounded-full bg-slate-700/60">
                  <motion.div
                    className="h-full rounded-full bg-gradient-to-r from-blue-400 via-teal-500 to-blue-600"
                    initial={{ width: "0%" }}
                    animate={{ width: isCompleted ? "100%" : isCurrent ? "60%" : "0%" }}
                    transition={{ duration: 0.4, ease: "easeOut" }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500">
            <span>Setting up your AI workspace</span>
            <span className="tabular-nums text-blue-400/90">{Math.round(progress)}%</span>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
