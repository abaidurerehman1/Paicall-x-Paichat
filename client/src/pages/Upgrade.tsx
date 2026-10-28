import { useState, useEffect } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/layout/PageHeader";
import { LoadingState } from "@/components/layout/LoadingState";
import { Check, Zap, Crown, Loader2, Star, CreditCard, Sparkles, ArrowRight, Globe } from "lucide-react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useBranding } from "@/components/BrandingProvider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { SiStripe, SiRazorpay, SiPaypal } from "react-icons/si";

const PaystackIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path d="M2 4h20v3H2V4zm0 6h20v3H2v-3zm0 6h14v3H2v-3z"/>
  </svg>
);

type GatewayType = "stripe" | "razorpay" | "paypal" | "paystack" | "mercadopago";

// Determine upgrade/downgrade by actual monthly price, not a hardcoded name→tier map —
// admins can name plans anything, so comparing real prices is the only way this stays
// correct for custom-named plans.
const getPlanChangeType = (currentPlan: Plan | undefined, targetPlan: Plan): "upgrade" | "downgrade" | "same" => {
  const currentPrice = parseFloat(currentPlan?.monthlyPrice ?? "0") || 0;
  const targetPrice = parseFloat(targetPlan.monthlyPrice) || 0;

  if (targetPrice > currentPrice) return "upgrade";
  if (targetPrice < currentPrice) return "downgrade";
  return "same";
};

interface CurrencyOption {
  code: string;
  symbol: string;
  name: string;
  gateways: GatewayType[];
}

interface Plan {
  id: string;
  name: string;
  displayName: string;
  description: string;
  monthlyPrice: string;
  yearlyPrice: string | null;
  razorpayMonthlyPrice: string | null;
  razorpayYearlyPrice: string | null;
  paystackMonthlyPrice: string | null;
  paystackYearlyPrice: string | null;
  mercadopagoMonthlyPrice: string | null;
  mercadopagoYearlyPrice: string | null;
  paypalMonthlyPrice: string | null;
  paypalYearlyPrice: string | null;
  stripeMonthlyPriceId: string | null;
  stripeYearlyPriceId: string | null;
  razorpayPlanId: string | null;
  razorpayYearlyPlanId: string | null;
  maxAgents: number;
  maxCampaigns: number;
  maxContactsPerCampaign: number;
  maxWebhooks: number;
  maxKnowledgeBases: number;
  maxFlows: number;
  maxPhoneNumbers: number;
  canChooseLlm: boolean;
  canPurchaseNumbers: boolean;
  includedCredits: number;
  features: any;
  sipEnabled?: boolean;
  restApiEnabled?: boolean;
  // Chat platform allowances
  chatMaxChatbots?: number;
  chatMaxMessages?: number;
  chatEmbedEnabled?: boolean;
  chatApiEnabled?: boolean;
}

interface PluginCapabilities {
  data?: {
    capabilities?: {
      [key: string]: boolean;
    };
  };
}

interface UserSubscription {
  id: string;
  planId: string;
  stripeSubscriptionId: string | null;
  razorpaySubscriptionId: string | null;
  paypalSubscriptionId: string | null;
  paystackSubscriptionCode: string | null;
  paystackEmailToken: string | null;
  mercadopagoSubscriptionId: string | null;
  status: string;
  billingPeriod: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  plan: Plan;
}

interface User {
  id: string;
  email: string;
  name: string;
  planType: string;
  credits: number;
}

interface PaymentGatewayConfig {
  stripeEnabled: boolean;
  razorpayEnabled: boolean;
  paypalEnabled: boolean;
  paystackEnabled: boolean;
  mercadopagoEnabled: boolean;
  razorpayKeyId?: string;
  stripeCurrency?: string;
  stripeCurrencySymbol?: string;
  paypalCurrency?: string;
  paypalCurrencySymbol?: string;
  paypalMode?: string;
  paystackCurrency?: string;
  paystackCurrencySymbol?: string;
  paystackCurrencies?: string[];
  paystackDefaultCurrency?: string;
  mercadopagoCurrency?: string;
  mercadopagoCurrencySymbol?: string;
  mercadopagoCurrencies?: string[];
}

interface RazorpayConfig {
  enabled: boolean;
  keyId: string | null;
}

declare global {
  interface Window {
    Razorpay: any;
  }
}

export function UpgradePlansContent() {
  const { toast } = useToast();
  const { branding } = useBranding();
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "yearly">("monthly");
  const [selectedCurrency, setSelectedCurrency] = useState<string>("");
  const [showPaymentDialog, setShowPaymentDialog] = useState(false);
  const [processingGateway, setProcessingGateway] = useState<string | null>(null);
  const [razorpayLoaded, setRazorpayLoaded] = useState(false);

  const { data: user, isLoading: userLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });

  const { data: plans, isLoading: plansLoading } = useQuery<Plan[]>({
    queryKey: ["/api/plans"],
  });

  const { data: subscription, isLoading: subscriptionLoading } = useQuery<UserSubscription | null>({
    queryKey: ["/api/user-subscription"],
  });

  const { data: paymentGateway } = useQuery<PaymentGatewayConfig>({
    queryKey: ["/api/settings/payment-gateway"],
  });

  const { data: razorpayConfig } = useQuery<RazorpayConfig>({
    queryKey: ["/api/razorpay/config"],
  });

  const { data: pluginCapabilities } = useQuery<PluginCapabilities>({
    queryKey: ["/api/plugins/capabilities"],
  });

  const sipPluginEnabled = pluginCapabilities?.data?.capabilities?.["sip-engine"] ?? false;
  const restApiPluginEnabled = pluginCapabilities?.data?.capabilities?.["rest-api"] ?? false;

  const [selectedGateway, setSelectedGateway] = useState<GatewayType | null>(null);

  const stripeEnabled = paymentGateway?.stripeEnabled ?? false;
  const razorpayEnabled = paymentGateway?.razorpayEnabled && razorpayConfig?.keyId;
  const paypalEnabled = paymentGateway?.paypalEnabled ?? false;
  const paystackEnabled = paymentGateway?.paystackEnabled ?? false;

  const currencySymbols: Record<string, string> = {
    "USD": "$", "EUR": "€", "GBP": "£", "CAD": "C$", "AUD": "A$",
    "JPY": "¥", "INR": "₹", "BRL": "R$", "MXN": "$", "CHF": "CHF",
    "NGN": "₦", "GHS": "₵", "ZAR": "R", "KES": "KSh",
    "ARS": "$", "CLP": "$", "COP": "$", "PEN": "S/", "UYU": "$"
  };

  const currencyNames: Record<string, string> = {
    "USD": "US Dollar", "EUR": "Euro", "GBP": "British Pound", "CAD": "Canadian Dollar",
    "AUD": "Australian Dollar", "JPY": "Japanese Yen", "INR": "Indian Rupee",
    "BRL": "Brazilian Real", "MXN": "Mexican Peso", "CHF": "Swiss Franc",
    "NGN": "Nigerian Naira", "GHS": "Ghanaian Cedi", "ZAR": "South African Rand",
    "KES": "Kenyan Shilling", "ARS": "Argentine Peso", "CLP": "Chilean Peso",
    "COP": "Colombian Peso", "PEN": "Peruvian Sol", "UYU": "Uruguayan Peso"
  };

  const buildAvailableCurrencies = (): CurrencyOption[] => {
    if (!paymentGateway) return [];
    
    const currencyMap = new Map<string, GatewayType[]>();
    
    if (paymentGateway.stripeEnabled && paymentGateway.stripeCurrency) {
      const curr = paymentGateway.stripeCurrency.toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), "stripe"]);
    }
    
    if (paymentGateway.razorpayEnabled) {
      currencyMap.set("INR", [...(currencyMap.get("INR") || []), "razorpay"]);
    }
    
    if (paymentGateway.paypalEnabled && paymentGateway.paypalCurrency) {
      const curr = paymentGateway.paypalCurrency.toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), "paypal"]);
    }
    
    if (paymentGateway.paystackEnabled && paymentGateway.paystackCurrency) {
      const curr = paymentGateway.paystackCurrency.toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), "paystack"]);
    }
    
    if (paymentGateway.mercadopagoEnabled && paymentGateway.mercadopagoCurrency) {
      const curr = paymentGateway.mercadopagoCurrency.toUpperCase();
      currencyMap.set(curr, [...(currencyMap.get(curr) || []), "mercadopago"]);
    }
    
    return Array.from(currencyMap.entries()).map(([code, gateways]) => ({
      code,
      symbol: currencySymbols[code] || code,
      name: currencyNames[code] || code,
      gateways
    }));
  };

  const getGatewaysForCurrency = (currencyCode: string): GatewayType[] => {
    const currencies = buildAvailableCurrencies();
    const currency = currencies.find(c => c.code === currencyCode);
    return currency?.gateways || [];
  };

  const MercadoPagoIcon = ({ className }: { className?: string }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 15h-2v-6h2v6zm4 0h-2v-6h2v6z"/>
    </svg>
  );

  const getGatewayInfo = (gateway: GatewayType): { icon: React.ComponentType<{ className?: string }>; name: string; recommended?: boolean } => {
    const info: Record<GatewayType, { icon: React.ComponentType<{ className?: string }>; name: string; recommended?: boolean }> = {
      stripe: { icon: SiStripe, name: "Stripe", recommended: true },
      razorpay: { icon: SiRazorpay, name: "Razorpay" },
      paypal: { icon: SiPaypal, name: "PayPal" },
      paystack: { icon: PaystackIcon, name: "Paystack" },
      mercadopago: { icon: MercadoPagoIcon, name: "MercadoPago" },
    };
    return info[gateway];
  };

  useEffect(() => {
    if (!paymentGateway?.razorpayEnabled) {
      return;
    }
    
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => setRazorpayLoaded(true);
    document.body.appendChild(script);
    return () => {
      if (document.body.contains(script)) {
        document.body.removeChild(script);
      }
    };
  }, [paymentGateway?.razorpayEnabled]);

  useEffect(() => {
    if (paymentGateway) {
      const currencies = buildAvailableCurrencies();
      if (currencies.length > 0) {
        // Priority: Stripe currency > first available currency > USD
        const stripeCurrencyOption = currencies.find(c => c.gateways.includes("stripe"));
        const defaultCurrencyOption = stripeCurrencyOption || currencies[0];
        const currencyCode = defaultCurrencyOption?.code || "USD";
        setSelectedCurrency(currencyCode);
        
        // Also auto-select the default gateway for the selected currency
        const gateways = defaultCurrencyOption?.gateways || [];
        if (gateways.length > 0) {
          // Prefer Stripe, then the first available gateway
          setSelectedGateway(gateways.includes("stripe") ? "stripe" : gateways[0]);
        }
      } else {
        setSelectedCurrency("USD");
      }
    }
  }, [paymentGateway]);

  const stripeCheckout = useMutation({
    mutationFn: async ({ planId, billingPeriod }: { planId: string; billingPeriod: string }) => {
      const response = await apiRequest("POST", "/api/stripe/create-checkout-session", {
        type: "subscription",
        planId,
        billingPeriod,
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create checkout session");
      }
      return response.json();
    },
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
      } else {
        toast({
          title: "Checkout Failed",
          description: "Payment initialization failed — please try again",
          variant: "destructive",
        });
        setProcessingGateway(null);
      }
    },
    onError: (error: any) => {
      toast({
        title: "Checkout Failed",
        description: error.message,
        variant: "destructive",
      });
      setProcessingGateway(null);
    },
  });

  const razorpaySubscription = useMutation({
    mutationFn: async ({ planId, billingPeriod }: { planId: string; billingPeriod: string }) => {
      const response = await apiRequest("POST", "/api/razorpay/create-subscription", {
        planId,
        billingPeriod,
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create subscription");
      }
      return response.json();
    },
    onSuccess: (data) => {
      if (!window.Razorpay || !razorpayLoaded) {
        toast({
          title: "Razorpay Not Loaded",
          description: "Please wait a moment and try again",
          variant: "destructive",
        });
        setProcessingGateway(null);
        return;
      }

      const options = {
        key: razorpayConfig?.keyId || paymentGateway?.razorpayKeyId,
        subscription_id: data.subscriptionId,
        name: branding.app_name || "",
        description: `${selectedPlan?.displayName} - ${billingPeriod === "yearly" ? "Yearly" : "Monthly"}`,
        handler: async function (response: any) {
          try {
            const verifyResponse = await apiRequest("POST", "/api/razorpay/verify-subscription", {
              razorpay_subscription_id: response.razorpay_subscription_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });

            if (verifyResponse.ok) {
              toast({
                title: "Subscription Active",
                description: "Your subscription has been activated successfully!",
              });
              window.location.href = "/app/billing?success=true";
            } else {
              const error = await verifyResponse.json();
              throw new Error(error.error || "Verification failed");
            }
          } catch (error: any) {
            toast({
              title: "Verification Failed",
              description: error.message,
              variant: "destructive",
            });
          }
          setProcessingGateway(null);
          setShowPaymentDialog(false);
        },
        modal: {
          ondismiss: function () {
            setProcessingGateway(null);
          },
        },
        prefill: {
          email: user?.email,
          name: user?.name,
        },
        theme: {
          color: "#6366f1",
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.open();
    },
    onError: (error: any) => {
      toast({
        title: "Subscription Failed",
        description: error.message,
        variant: "destructive",
      });
      setProcessingGateway(null);
    },
  });

  const paypalSubscription = useMutation({
    mutationFn: async ({ planId, billingPeriod }: { planId: string; billingPeriod: string }) => {
      const response = await apiRequest("POST", "/api/paypal/create-subscription", { planId, billingPeriod });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create PayPal subscription");
      }
      return response.json();
    },
    onSuccess: (data) => {
      if (data.approvalUrl) {
        window.location.href = data.approvalUrl;
      } else {
        toast({
          title: "Subscription Failed",
          description: "Payment initialization failed — please try again",
          variant: "destructive",
        });
        setProcessingGateway(null);
      }
    },
    onError: (error: any) => {
      toast({ title: "Subscription Failed", description: error.message, variant: "destructive" });
      setProcessingGateway(null);
    },
  });

  const paystackSubscription = useMutation({
    mutationFn: async ({ planId, billingPeriod }: { planId: string; billingPeriod: string }) => {
      const response = await apiRequest("POST", "/api/paystack/initialize-subscription", { planId, billingPeriod });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create Paystack subscription");
      }
      return response.json();
    },
    onSuccess: (data) => {
      if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
      } else {
        toast({
          title: "Subscription Failed",
          description: "Payment initialization failed — please try again",
          variant: "destructive",
        });
        setProcessingGateway(null);
      }
    },
    onError: (error: any) => {
      toast({ title: "Subscription Failed", description: error.message, variant: "destructive" });
      setProcessingGateway(null);
    },
  });

  const mercadopagoSubscription = useMutation({
    mutationFn: async ({ planId, billingPeriod }: { planId: string; billingPeriod: string }) => {
      const response = await apiRequest("POST", "/api/mercadopago/create-subscription", { planId, billingPeriod });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create MercadoPago subscription");
      }
      return response.json();
    },
    onSuccess: (data) => {
      if (data.initPoint) {
        window.location.href = data.initPoint;
      } else {
        toast({
          title: "Subscription Failed",
          description: "Payment initialization failed — please try again",
          variant: "destructive",
        });
        setProcessingGateway(null);
      }
    },
    onError: (error: any) => {
      toast({ title: "Subscription Failed", description: error.message, variant: "destructive" });
      setProcessingGateway(null);
    },
  });

  const handleUpgradeClick = (plan: Plan) => {
    setSelectedPlan(plan);
    setBillingPeriod("monthly");
    const currencies = buildAvailableCurrencies();
    if (currencies.length > 0) {
      const isCurrentSelectionValid = selectedCurrency && currencies.some(c => c.code === selectedCurrency);
      if (!isCurrentSelectionValid) {
        const defaultCurrency = currencies[0];
        setSelectedCurrency(defaultCurrency.code);
        const gateways = defaultCurrency.gateways;
        if (gateways.includes("stripe")) {
          setSelectedGateway("stripe");
        } else {
          setSelectedGateway(gateways[0] || null);
        }
      }
    }
    setShowPaymentDialog(true);
  };

  const handleProceedToPayment = () => {
    if (!selectedPlan || !selectedGateway) return;
    
    setProcessingGateway(selectedGateway);
    
    switch (selectedGateway) {
      case "stripe":
        stripeCheckout.mutate({ planId: selectedPlan.id, billingPeriod });
        break;
      case "razorpay":
        if (!razorpayLoaded) {
          toast({ title: "Payment Gateway Loading", description: "Razorpay is still loading. Please try again.", variant: "destructive" });
          setProcessingGateway(null);
          return;
        }
        razorpaySubscription.mutate({ planId: selectedPlan.id, billingPeriod });
        break;
      case "paypal":
        paypalSubscription.mutate({ planId: selectedPlan.id, billingPeriod });
        break;
      case "paystack":
        paystackSubscription.mutate({ planId: selectedPlan.id, billingPeriod });
        break;
      case "mercadopago":
        mercadopagoSubscription.mutate({ planId: selectedPlan.id, billingPeriod });
        break;
    }
  };

  if (userLoading || plansLoading || subscriptionLoading) {
    return (
      <LoadingState />
    );
  }

  const currentPlanName = subscription?.plan?.name || user?.planType || "free";
  const currentPlan = subscription?.plan || plans?.find((p) => p.name === currentPlanName);

  const sortedPlans = [...(plans || [])].sort((a, b) => {
    if (a.name === "free") return -1;
    if (b.name === "free") return 1;
    return parseFloat(a.monthlyPrice) - parseFloat(b.monthlyPrice);
  });

  const isPremium = currentPlanName !== "free";
  
  const getGatewayForCurrency = (currencyCode: string): GatewayType | null => {
    const currencies = buildAvailableCurrencies();
    const currency = currencies.find(c => c.code === currencyCode);
    if (!currency || currency.gateways.length === 0) return null;
    if (currency.gateways.includes("stripe")) return "stripe";
    return currency.gateways[0];
  };

  const getPlanPrice = (plan: Plan, currencyCode: string, period: "monthly" | "yearly"): { price: string; symbol: string } => {
    const gateway = getGatewayForCurrency(currencyCode);
    const symbol = currencySymbols[currencyCode] || "$";
    
    // Gateway-specific pricing with fallback to Stripe/default prices
    if (gateway === "razorpay") {
      const price = period === "yearly" ? plan.razorpayYearlyPrice : plan.razorpayMonthlyPrice;
      return { price: price || (period === "yearly" ? plan.yearlyPrice : plan.monthlyPrice) || "0", symbol };
    }
    
    // Paystack pricing (Africa: NGN, GHS, ZAR, KES)
    if (gateway === "paystack") {
      const price = period === "yearly" ? plan.paystackYearlyPrice : plan.paystackMonthlyPrice;
      return { price: price || (period === "yearly" ? plan.yearlyPrice : plan.monthlyPrice) || "0", symbol };
    }
    
    // MercadoPago pricing (LATAM: BRL, MXN, ARS, CLP, COP)
    if (gateway === "mercadopago") {
      const price = period === "yearly" ? plan.mercadopagoYearlyPrice : plan.mercadopagoMonthlyPrice;
      return { price: price || (period === "yearly" ? plan.yearlyPrice : plan.monthlyPrice) || "0", symbol };
    }
    
    // PayPal has its own configurable price, falling back to the default price
    if (gateway === "paypal") {
      const price = period === "yearly" ? plan.paypalYearlyPrice : plan.paypalMonthlyPrice;
      return { price: price || (period === "yearly" ? plan.yearlyPrice : plan.monthlyPrice) || "0", symbol };
    }

    // Stripe uses default pricing
    return {
      price: (period === "yearly" ? plan.yearlyPrice : plan.monthlyPrice) || "0",
      symbol
    };
  };

  const displaySymbol = currencySymbols[selectedCurrency] || paymentGateway?.stripeCurrencySymbol || "$";

  return (
    <div className="space-y-8" id="upgrade-plans">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {isPremium ? "Your Plan" : "Upgrade Your Plan"}
            {isPremium && (
              <Badge className="bg-primary hover:bg-primary-hover text-primary-foreground" data-testid="badge-premium-member">
                <Crown className="h-3 w-3 mr-1" />
                Premium
              </Badge>
            )}
          </span>
        }
        description={isPremium ? "Manage your subscription and billing" : "Choose the plan that fits your needs"}
        icon={Sparkles}
        actions={
          buildAvailableCurrencies().length > 1 && (
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-muted-foreground" />
              <Select value={selectedCurrency} onValueChange={setSelectedCurrency}>
                <SelectTrigger className="w-[140px] bg-card/80" aria-label="Select currency" data-testid="select-currency">
                  <SelectValue placeholder="Currency" />
                </SelectTrigger>
                <SelectContent>
                  {buildAvailableCurrencies().map((currency) => (
                    <SelectItem key={currency.code} value={currency.code}>
                      {currency.symbol} {currency.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        }
      />

      <div className={`grid grid-cols-1 ${sortedPlans.length === 2 ? "md:grid-cols-2" : sortedPlans.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2 lg:grid-cols-3"} gap-6`}>
        {sortedPlans.map((plan, index) => {
          const isCurrentPlan = currentPlanName === plan.name;
          const isFree = plan.name === "free";
          const isRecommended = !isFree && index === 1;
          const planChangeType = getPlanChangeType(currentPlan, plan);

          const monthlyPriceInfo = getPlanPrice(plan, selectedCurrency, "monthly");
          const yearlyPriceInfo = getPlanPrice(plan, selectedCurrency, "yearly");
          
          const monthlyPrice = `${monthlyPriceInfo.symbol}${monthlyPriceInfo.price}`;
          const yearlyPrice = yearlyPriceInfo.price !== "0" ? `${yearlyPriceInfo.symbol}${yearlyPriceInfo.price}` : null;

          const yearlySavings = monthlyPriceInfo.price && yearlyPriceInfo.price !== "0"
            ? (parseFloat(monthlyPriceInfo.price) * 12 - parseFloat(yearlyPriceInfo.price)).toFixed(0)
            : null;

          return (
            <Card
              key={plan.id}
              className={`relative transition-all duration-200 ${
                isCurrentPlan
                  ? "ring-2 ring-primary bg-soft-blue/40"
                  : isRecommended && !isCurrentPlan
                    ? "ring-1 ring-primary/40"
                    : "hover:border-primary/40"
              }`}
              data-testid={`card-plan-${plan.name}`}
            >
              {isRecommended && !isCurrentPlan && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <Badge className="bg-primary text-primary-foreground shadow-sm gap-1">
                    <Crown className="h-3 w-3" />
                    Most Popular
                  </Badge>
                </div>
              )}

              <div className="p-6 space-y-6">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <div className={`h-8 w-8 rounded-lg flex items-center justify-center ${isFree ? "bg-muted" : "bg-soft-blue text-primary"}`}>
                      {isFree ? (
                        <Zap className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <Crown className="h-4 w-4" />
                      )}
                    </div>
                    <h2 className="text-xl font-bold text-foreground">{plan.displayName}</h2>
                  </div>
                  <p className="text-sm text-muted-foreground">{plan.description}</p>
                </div>

                <div className="pb-4 border-b border-border">
                  {isFree ? (
                    <>
                      <div className="text-3xl font-bold text-foreground">Free</div>
                      <p className="text-sm text-muted-foreground">Forever</p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-bold text-foreground">{monthlyPrice}</span>
                        <span className="text-muted-foreground text-sm">/month</span>
                      </div>
                      {yearlyPrice && yearlySavings && (
                        <p className="text-sm text-success mt-1">
                          Save {monthlyPriceInfo.symbol}{yearlySavings}/year
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div className="space-y-3">
                  {plan.maxAgents === -1 ? (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm font-medium">Unlimited AI Agents</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">{plan.maxAgents} AI Agent{plan.maxAgents > 1 ? "s" : ""}</span>
                    </div>
                  )}

                  {plan.maxCampaigns === -1 ? (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm font-medium">Unlimited Campaigns</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">{plan.maxCampaigns} Campaign{plan.maxCampaigns > 1 ? "s" : ""}</span>
                    </div>
                  )}

                  {plan.maxContactsPerCampaign === -1 ? (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm font-medium">Unlimited Contacts</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">Max {plan.maxContactsPerCampaign} contacts</span>
                    </div>
                  )}

                  {plan.canPurchaseNumbers && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">Own phone numbers</span>
                    </div>
                  )}

                  {plan.canChooseLlm && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">Choose your LLM</span>
                    </div>
                  )}

                  {plan.maxFlows !== undefined && plan.maxFlows > 0 && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">
                        {plan.maxFlows >= 999 ? "Unlimited" : plan.maxFlows} Flow Automation{plan.maxFlows !== 1 && plan.maxFlows < 999 ? "s" : ""}
                      </span>
                    </div>
                  )}

                  {plan.maxKnowledgeBases !== undefined && plan.maxKnowledgeBases > 0 && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">
                        {plan.maxKnowledgeBases >= 999 ? "Unlimited" : plan.maxKnowledgeBases} Knowledge Base{plan.maxKnowledgeBases !== 1 && plan.maxKnowledgeBases < 999 ? "s" : ""}
                      </span>
                    </div>
                  )}

                  {plan.maxWebhooks !== undefined && plan.maxWebhooks > 0 && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">
                        {plan.maxWebhooks >= 999 ? "Unlimited" : plan.maxWebhooks} Webhook{plan.maxWebhooks !== 1 && plan.maxWebhooks < 999 ? "s" : ""}
                      </span>
                    </div>
                  )}

                  {plan.maxPhoneNumbers !== undefined && plan.maxPhoneNumbers > 0 && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">
                        {plan.maxPhoneNumbers >= 999 ? "Unlimited" : plan.maxPhoneNumbers} Phone Number{plan.maxPhoneNumbers !== 1 && plan.maxPhoneNumbers < 999 ? "s" : ""}
                      </span>
                    </div>
                  )}

                  {/* Chat platform allowances */}
                  {plan.chatMaxChatbots !== undefined && plan.chatMaxChatbots > 0 && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">
                        {plan.chatMaxChatbots} Chatbot{plan.chatMaxChatbots !== 1 ? "s" : ""} · {(plan.chatMaxMessages ?? 0).toLocaleString()} chat messages/mo
                      </span>
                    </div>
                  )}

                  {plan.chatEmbedEnabled && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">Chatbot on your website (widget & public link)</span>
                    </div>
                  )}

                  {plan.chatApiEnabled && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">Chat API access</span>
                    </div>
                  )}

                  {plan.includedCredits > 0 && (
                    <div className="flex items-center gap-2">
                      <Star className="h-4 w-4 text-primary flex-shrink-0" />
                      <span className="text-sm font-medium">{plan.includedCredits} included credits</span>
                    </div>
                  )}

                  {!isFree && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">Priority support</span>
                    </div>
                  )}

                  {/* SIP Trunk feature - only show if SIP Engine plugin is enabled AND plan has SIP access */}
                  {sipPluginEnabled && plan.sipEnabled && !isFree && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">SIP Trunk Access</span>
                    </div>
                  )}

                  {/* REST API feature - only show if REST API plugin is enabled AND plan has REST API access */}
                  {restApiPluginEnabled && plan.restApiEnabled && !isFree && (
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-success flex-shrink-0" />
                      <span className="text-sm">REST API Access</span>
                    </div>
                  )}
                </div>

                <Button
                  variant={isCurrentPlan ? "outline" : isFree ? "outline" : "default"}
                  className="w-full"
                  disabled={isCurrentPlan || isFree}
                  onClick={() => !isCurrentPlan && !isFree && handleUpgradeClick(plan)}
                  data-testid={`button-select-${plan.name}`}
                >
                  {isCurrentPlan ? (
                    "Current Plan"
                  ) : isFree ? (
                    "Free Tier"
                  ) : planChangeType === "downgrade" ? (
                    <>
                      Downgrade
                      <ArrowRight className="h-4 w-4 ml-2" />
                    </>
                  ) : (
                    <>
                      Upgrade
                      <ArrowRight className="h-4 w-4 ml-2" />
                    </>
                  )}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="p-6 bg-muted/40 border-border">
        <div className="flex items-start gap-4">
          <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
            <CreditCard className="h-5 w-5 text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <h3 className="text-lg font-semibold text-foreground">Credit-Based Calling</h3>
            <p className="text-sm text-muted-foreground">
              Premium plan users can purchase credits for making calls. 1 credit = 60 seconds of call time (rounded up).
              For example, a 62-second call uses 2 credits.
            </p>
          </div>
        </div>
      </Card>

      <Dialog open={showPaymentDialog && selectedPlan !== null} onOpenChange={setShowPaymentDialog}>
        <DialogContent className="sm:max-w-lg">
          {selectedPlan && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5" />
                  Subscribe to {selectedPlan.displayName}
                </DialogTitle>
                <DialogDescription>
                  Choose your currency, payment method, and billing period
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-6 py-4">
                {buildAvailableCurrencies().length > 1 && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium flex items-center gap-2">
                      <Globe className="h-4 w-4" />
                      Currency
                    </label>
                    <Select
                      value={selectedCurrency}
                      onValueChange={(v) => {
                        setSelectedCurrency(v);
                        const gateways = getGatewaysForCurrency(v);
                        if (gateways.length > 0 && (!selectedGateway || !gateways.includes(selectedGateway))) {
                          setSelectedGateway(gateways.includes("stripe") ? "stripe" : gateways[0]);
                        }
                      }}
                    >
                      <SelectTrigger aria-label="Currency" data-testid="select-currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {buildAvailableCurrencies().map((currency) => (
                          <SelectItem key={currency.code} value={currency.code}>
                            {currency.symbol} {currency.code} - {currency.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {buildAvailableCurrencies().length === 0 ? (
                  // No gateway has been configured on this server at all (checked at the
                  // account/admin level, not per-user) — surface that plainly instead of
                  // silently rendering an empty picker with just "please select a payment
                  // method", which gives no indication that there's nothing TO select.
                  <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning" data-testid="text-no-payment-gateway">
                    No payment method is available yet. Please contact support — this needs to be configured by an administrator.
                  </div>
                ) : selectedCurrency && getGatewaysForCurrency(selectedCurrency).length > 0 && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Payment Method</label>
                    <RadioGroup
                      value={selectedGateway ?? undefined}
                      onValueChange={(v) => setSelectedGateway(v as GatewayType)}
                      className="gap-2"
                    >
                      {getGatewaysForCurrency(selectedCurrency).map((gateway) => {
                        const info = getGatewayInfo(gateway);
                        const Icon = info.icon;
                        const isSelected = selectedGateway === gateway;
                        return (
                          <Label
                            key={gateway}
                            htmlFor={`gateway-${gateway}`}
                            className={`flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                              isSelected
                                ? "border-primary bg-soft-blue/40"
                                : "border-border hover-elevate"
                            }`}
                            data-testid={`button-gateway-${gateway}`}
                          >
                            <RadioGroupItem value={gateway} id={`gateway-${gateway}`} />
                            <Icon className="h-4 w-4 shrink-0" />
                            <span className="text-sm font-medium flex-1">{info.name}</span>
                            {info.recommended && (
                              <Badge variant="secondary" className="text-[10px] px-1.5 py-0.5">
                                Recommended
                              </Badge>
                            )}
                          </Label>
                        );
                      })}
                    </RadioGroup>
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-sm font-medium">Billing Period</label>
                  <Select value={billingPeriod} onValueChange={(v) => setBillingPeriod(v as "monthly" | "yearly")}>
                    <SelectTrigger aria-label="Billing period" data-testid="select-billing-period">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly">
                        Monthly - {(() => {
                          const { price, symbol } = getPlanPrice(selectedPlan, selectedCurrency, "monthly");
                          return `${symbol}${parseFloat(price).toFixed(2)}`;
                        })()}/month
                      </SelectItem>
                      {selectedPlan.yearlyPrice && (
                        <SelectItem value="yearly">
                          Yearly - {(() => {
                            const { price, symbol } = getPlanPrice(selectedPlan, selectedCurrency, "yearly");
                            return `${symbol}${parseFloat(price).toFixed(2)}`;
                          })()}/year
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </div>

                <div className="rounded-lg border border-border bg-muted/40 p-4 space-y-3">
                  <div className="flex justify-between items-center text-sm text-muted-foreground">
                    <span>{selectedPlan.displayName} · {billingPeriod === "yearly" ? "Yearly" : "Monthly"}</span>
                  </div>
                  <div className="flex justify-between items-baseline">
                    <span className="text-sm text-muted-foreground">Total</span>
                    <span className="text-2xl font-bold">
                      {(() => {
                        const { price, symbol } = getPlanPrice(selectedPlan, selectedCurrency, billingPeriod);
                        return `${symbol}${parseFloat(price).toFixed(2)}`;
                      })()}
                      <span className="text-sm font-normal text-muted-foreground">
                        /{billingPeriod === "yearly" ? "year" : "month"}
                      </span>
                    </span>
                  </div>
                  {selectedGateway && (
                    <div className="flex items-center gap-2 pt-3 border-t border-border text-xs text-muted-foreground">
                      {(() => {
                        const info = getGatewayInfo(selectedGateway);
                        const Icon = info.icon;
                        return (
                          <>
                            <div className={`rounded p-1 ${
                              selectedGateway === "stripe" ? "bg-[#635bff]" :
                              selectedGateway === "razorpay" ? "bg-[#072654]" :
                              selectedGateway === "paypal" ? "bg-[#003087]" :
                              selectedGateway === "paystack" ? "bg-[#00C3F7]" :
                              "bg-slate-600"
                            }`}>
                              <Icon className="h-3 w-3 text-foreground" />
                            </div>
                            <span>Secure payment via {info.name}</span>
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <Button
                  className="w-full"
                  size="lg"
                  disabled={!selectedGateway || processingGateway !== null}
                  onClick={handleProceedToPayment}
                  data-testid="button-proceed-payment"
                >
                  {processingGateway ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Processing...
                    </>
                  ) : (
                    <>
                      {selectedGateway && (() => {
                        const Icon = getGatewayInfo(selectedGateway).icon;
                        return <Icon className="h-4 w-4 mr-2" />;
                      })()}
                      Proceed to Payment
                    </>
                  )}
                </Button>

                {!selectedGateway && buildAvailableCurrencies().length > 0 && (
                  <p className="text-xs text-muted-foreground text-center">
                    Please select a payment method to continue.
                  </p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function Upgrade() {
  return <UpgradePlansContent />;
}
