import { useAuth } from "@/chat/contexts/AuthContext";

/** Onboarding is optional locally — treat as completed unless profile says otherwise. */
export const useOnboarding = () => {
  const { user, loading } = useAuth();
  return {
    onboardingCompleted: user?.onboarding_completed ?? true,
    loading,
  };
};
