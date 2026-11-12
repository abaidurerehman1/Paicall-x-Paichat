import { UsageTab } from "@/components/billing/UsagePanels";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { CreditCard, Download, Plus, Loader2, Check, Crown, Calendar, AlertCircle, Wallet, Coins, Receipt, TrendingUp, Sparkles, ArrowUpRight, Clock, Globe, FileText, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow, format } from "date-fns";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useState, useEffect } from "react";
import { useSearch, useLocation } from "wouter";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CreditPurchaseDialog } from "@/components/CreditPurchaseDialog";
import { useTranslation } from "react-i18next";
import { UpgradePlansContent } from "@/pages/Upgrade";
import { PlanUsageCard } from "@/components/billing/PlanUsageCard";

type GatewayType = "stripe" | "razorpay" | "paypal" | "paystack" | "mercadopago";

interface CurrencyOption {
  code: string;
  symbol: string;
  name: string;
  gateways: GatewayType[];
}

interface PaymentGatewayConfig {
  stripeEnabled: boolean;
  razorpayEnabled: boolean;
  paypalEnabled: boolean;
  paystackEnabled: boolean;
  mercadopagoEnabled: boolean;
  stripePublicKey?: string;
  stripeCurrency?: string;
  stripeCurrencySymbol?: string;
  stripeCurrencyLocked?: boolean;
  razorpayKeyId?: string;
  razorpayCurrency?: string;
  razorpayCurrencySymbol?: string;
  paypalClientId?: string;
  paypalCurrency?: string;
  paypalCurrencySymbol?: string;
  paypalMode?: string;
  paystackPublicKey?: string;
  paystackCurrency?: string;
  paystackCurrencySymbol?: string;
  paystackCurrencies?: string[];
  paystackDefaultCurrency?: string;
  mercadopagoPublicKey?: string;
  mercadopagoCurrency?: string;
  mercadopagoCurrencySymbol?: string;
  mercadopagoCurrencies?: string[];
}

interface User {
  credits: number;
  planId: string | null;
  email?: string;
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
  maxAgents: number;
  maxCampaigns: number;
  maxContactsPerCampaign: number;
  includedCredits: number;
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
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  plan: Plan;
}

interface CreditPackage {
  id: string;
  name: string;
  description: string | null;
  credits: number;
  price: string;
  razorpayPrice: string | null;
  paypalPrice: string | null;
  paystackPrice: string | null;
  mercadopagoPrice: string | null;
  isActive: boolean;
  stripePriceId: string | null;
}

interface CreditTransaction {
  id: string;
  type: string;
  amount: number;
  description: string;
  createdAt: string;
  stripePaymentId: string | null;
}

export default function Billing() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [loadingCheckout, setLoadingCheckout] = useState<string | null>(null);
  const [purchaseDialogOpen, setPurchaseDialogOpen] = useState(false);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string>("");
  const [activeTab, setActiveTab] = useState("plans");
  const [transactionPage, setTransactionPage] = useState(0);
  const transactionPageSize = 10;

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    const tab = params.get("tab");
    if (tab === "plans") {
      setActiveTab("plans");
    } else if (tab === "packs") {
      setActiveTab("packs");
    } else if (tab === "history" || tab === "credits") {
      setActiveTab("history");
    } else if (tab === "usage") {
      setActiveTab("usage");
    }
  }, [searchString]);

  const handleTabChange = (value: string) => {
    setActiveTab(value);
    if (value === "plans") {
      setLocation("/app/billing");
    } else {
      setLocation(`/app/billing?tab=${value}`);
    }
  };

  const { data: transactions, isLoading: transactionsLoading } = useQuery<CreditTransaction[]>({
    queryKey: ["/api/credit-transactions"],
  });

  const totalTransactionPages = transactions ? Math.ceil(transactions.length / transactionPageSize) : 0;
  
  useEffect(() => {
    if (transactions && transactionPage >= totalTransactionPages && totalTransactionPages > 0) {
      setTransactionPage(totalTransactionPages - 1);
    }
  }, [transactions, transactionPage, totalTransactionPages]);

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

  const { data: user, isLoading: userLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });

  const { data: paymentGateway, isLoading: gatewayLoading } = useQuery<PaymentGatewayConfig>({
    queryKey: ["/api/settings/payment-gateway"],
  });

  const { data: plans, isLoading: plansLoading } = useQuery<Plan[]>({
    queryKey: ["/api/plans"],
  });

  const { data: subscription, isLoading: subscriptionLoading } = useQuery<UserSubscription | null>({
    queryKey: ["/api/user-subscription"],
  });

  const { data: packages, isLoading: packagesLoading } = useQuery<CreditPackage[]>({
    queryKey: ["/api/credit-packages"],
  });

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

  const getGatewayForCurrency = (currencyCode: string): GatewayType | null => {
    const currencies = buildAvailableCurrencies();
    const currency = currencies.find(c => c.code === currencyCode);
    if (!currency || currency.gateways.length === 0) return null;
    if (currency.gateways.includes("stripe")) return "stripe";
    return currency.gateways[0];
  };

  const getPackagePrice = (pkg: CreditPackage, currencyCode: string): { price: string; symbol: string } => {
    const gateway = getGatewayForCurrency(currencyCode);
    const symbol = currencySymbols[currencyCode] || "$";
    
    switch (gateway) {
      case "razorpay":
        return { price: pkg.razorpayPrice || pkg.price, symbol };
      case "paypal":
        return { price: pkg.paypalPrice || pkg.price, symbol };
      case "paystack":
        return { price: pkg.paystackPrice || pkg.price, symbol };
      case "mercadopago":
        return { price: pkg.mercadopagoPrice || pkg.price, symbol };
      default:
        return { price: pkg.price, symbol: paymentGateway?.stripeCurrencySymbol || "$" };
    }
  };

  useEffect(() => {
    if (paymentGateway && !selectedCurrency) {
      const currencies = buildAvailableCurrencies();
      if (currencies.length > 0) {
        if (paymentGateway.stripeEnabled && paymentGateway.stripeCurrency) {
          setSelectedCurrency(paymentGateway.stripeCurrency.toUpperCase());
        } else {
          setSelectedCurrency(currencies[0].code);
        }
      }
    }
  }, [paymentGateway]);

  useEffect(() => {
    const handlePaymentRedirect = async () => {
      const params = new URLSearchParams(window.location.search);
      
      const stripeSessionId = params.get("session_id");
      const stripeSuccess = params.get("success");
      const paypalSubscription = params.get("paypal_subscription");
      const paypalSubscriptionId = params.get("subscription_id");
      const paystackSubscription = params.get("paystack_subscription");
      const paystackCredits = params.get("paystack_credits");
      const mercadopago = params.get("mercadopago");
      const mercadopagoSubscription = params.get("mercadopago_subscription");
      const mercadopagoPreapprovalId = params.get("preapproval_id");
      const reference = params.get("reference");
      const packageId = params.get("package_id");
      const planId = params.get("plan_id");
      const billingPeriod = params.get("billing_period");
      const paymentId = params.get("payment_id");
      
      const clearUrlParams = () => {
        window.history.replaceState({}, "", window.location.pathname);
      };
      
      try {
        if (stripeSuccess === "true" && stripeSessionId) {
          const response = await apiRequest("POST", "/api/stripe/verify-session", { sessionId: stripeSessionId });
          if (response.ok) {
            toast({
              title: t("billing.toast.paymentSuccess"),
              description: t("billing.toast.paymentSuccessDesc"),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
            queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
          } else {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || "Payment verification failed");
          }
          clearUrlParams();
        }

        else if (paystackSubscription === "success" && reference) {
          const response = await apiRequest("POST", "/api/paystack/verify-subscription", { reference });
          if (response.ok) {
            toast({
              title: t("billing.toast.subscriptionSuccess"),
              description: t("billing.toast.subscriptionSuccessDesc"),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
          } else {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || "Subscription verification failed");
          }
          clearUrlParams();
        }

        else if (paystackCredits === "success" && reference && packageId) {
          const response = await apiRequest("POST", "/api/paystack/verify-credits", { reference, packageId });
          if (response.ok) {
            toast({
              title: t("billing.toast.paymentSuccess"),
              description: t("billing.toast.paymentSuccessDesc"),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
          } else {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || "Credit purchase verification failed");
          }
          clearUrlParams();
        }

        else if (mercadopago === "success" && paymentId) {
          const response = await apiRequest("POST", "/api/mercadopago/verify-payment", { paymentId });
          if (response.ok) {
            toast({
              title: t("billing.toast.paymentSuccess"),
              description: t("billing.toast.paymentSuccessDesc"),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
          } else {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || "Payment verification failed");
          }
          clearUrlParams();
        }
        
        else if (mercadopagoSubscription === "success" && mercadopagoPreapprovalId && planId) {
          const response = await apiRequest("POST", "/api/mercadopago/confirm-subscription", {
            subscriptionId: mercadopagoPreapprovalId,
            planId,
            billingPeriod: billingPeriod || "monthly",
          });
          if (response.ok) {
            toast({
              title: t("billing.toast.subscriptionSuccess"),
              description: t("billing.toast.subscriptionSuccessDesc"),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
          } else {
            const error = await response.json();
            throw new Error(error.error || "Subscription confirmation failed");
          }
          clearUrlParams();
        }
        
        else if (paypalSubscription === "success" && paypalSubscriptionId && planId) {
          const response = await apiRequest("POST", "/api/paypal/confirm-subscription", {
            subscriptionId: paypalSubscriptionId,
            planId,
            billingPeriod: billingPeriod || "monthly",
          });
          if (response.ok) {
            toast({
              title: t("billing.toast.subscriptionSuccess"),
              description: t("billing.toast.subscriptionSuccessDesc"),
            });
            queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
            queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
          } else {
            const error = await response.json();
            throw new Error(error.error || "Subscription confirmation failed");
          }
          clearUrlParams();
        }
        
        else if (mercadopago === "failed" || mercadopago === "pending") {
          toast({
            title: mercadopago === "pending" ? "Payment Pending" : "Payment Failed",
            description: mercadopago === "pending" ? "Your payment is being processed." : "Your payment could not be completed.",
            variant: mercadopago === "failed" ? "destructive" : "default",
          });
          clearUrlParams();
        }
      } catch (error: any) {
        console.error("Payment verification error:", error);
        toast({
          title: "Verification Failed",
          description: error.message || "Could not verify your payment. Please contact support.",
          variant: "destructive",
        });
        clearUrlParams();
      }
    };
    
    handlePaymentRedirect();
  }, []);

  const cancelMutation = useMutation({
    mutationFn: async () => {
      // Determine which gateway to use based on the subscription
      let endpoint: string;
      if (subscription?.razorpaySubscriptionId) {
        endpoint = "/api/razorpay/cancel-subscription";
      } else if (subscription?.paypalSubscriptionId) {
        endpoint = "/api/paypal/cancel-subscription";
      } else if (subscription?.paystackSubscriptionCode) {
        endpoint = "/api/paystack/cancel-subscription";
      } else if (subscription?.mercadopagoSubscriptionId) {
        endpoint = "/api/mercadopago/cancel-subscription";
      } else {
        endpoint = "/api/stripe/cancel-subscription";
      }
      
      const response = await apiRequest("POST", endpoint);
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to cancel subscription");
      }
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: t("billing.subscriptionCancelled"),
        description: t("billing.subscriptionCancelledMessage"),
      });
      setCancelDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
    },
    onError: (error: any) => {
      toast({
        title: t("billing.cancelFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const reactivateMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/stripe/reactivate-subscription");
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to reactivate subscription");
      }
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: t("billing.reactivateSuccess"),
        description: t("billing.reactivateSuccessMessage"),
      });
      queryClient.invalidateQueries({ queryKey: ["/api/user-subscription"] });
    },
    onError: (error: any) => {
      toast({
        title: t("billing.reactivateFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handlePurchaseCredits = (packageId: string) => {
    setLoadingCheckout(`package-${packageId}`);
    setSelectedPackageId(packageId);
    setPurchaseDialogOpen(true);
  };

  const handlePurchaseDialogOpenChange = (open: boolean) => {
    setPurchaseDialogOpen(open);
    if (!open) {
      setLoadingCheckout(null);
    }
  };

  const handlePurchaseSuccess = () => {
    setLoadingCheckout(null);
    queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    queryClient.invalidateQueries({ queryKey: ["/api/credit-transactions"] });
  };

  const handleExportTransactions = () => {
    window.open("/api/credit-transactions/export", "_blank");
  };

  if (userLoading || plansLoading || subscriptionLoading || packagesLoading || transactionsLoading || gatewayLoading) {
    return (
      <LoadingState />
    );
  }

  const currentBalance = user?.credits || 0;
  const hasActiveSubscription = subscription && subscription.status === "active";

  return (
    <div className="space-y-8">
      <PageHeader
        title={t("billing.title")}
        description={t("billing.subtitle")}
        icon={Wallet}
        actions={
          !hasActiveSubscription || subscription?.plan.name === "free" ? (
            <Button
              onClick={() => {
                // If we're already on the Plans tab, handleTabChange alone is a no-op —
                // scroll to the plan cards too so the click always does something visible,
                // instead of silently doing nothing when Plans (the default tab) is already active.
                handleTabChange("plans");
                setTimeout(() => {
                  document.getElementById("upgrade-plans")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 50);
              }}
              data-testid="button-header-upgrade"
            >
              <Crown className="h-4 w-4 mr-2" />
              {t("billing.upgrade")}
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          label={t("billing.currentBalance")}
          value={currentBalance.toLocaleString()}
          icon={Coins}
          accent="slate"
          valueTestId="text-header-balance"
        />
        <StatCard
          label={t("billing.currentPlan")}
          value={subscription?.plan.displayName || t("billing.free")}
          icon={Crown}
          accent="indigo"
        />
        <StatCard
          label={t("billing.transactions")}
          value={transactions?.length || 0}
          icon={Receipt}
          accent="violet"
        />
        <StatCard
          label={t("common.status")}
          value={<span className="capitalize">{subscription?.status || t("common.active")}</span>}
          icon={Check}
          accent="emerald"
        />
      </div>

      <PlanUsageCard planName={subscription?.plan.displayName || t("billing.free")} credits={currentBalance} />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="mb-6">
          <TabsTrigger value="plans" className="gap-2" data-testid="tab-plans">
            <Crown className="h-4 w-4" />
            {t("billing.plans") || "Plans"}
          </TabsTrigger>
          <TabsTrigger value="packs" className="gap-2" data-testid="tab-packs">
            <Coins className="h-4 w-4" />
            {t("billing.creditPacks") || "Credit Packs"}
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-2" data-testid="tab-history">
            <FileText className="h-4 w-4" />
            {t("billing.transactionHistory") || "Transaction History"}
          </TabsTrigger>
          <TabsTrigger value="usage" className="gap-2" data-testid="tab-usage">
            <Coins className="h-4 w-4" />
            Usage
          </TabsTrigger>
        </TabsList>

        <TabsContent value="usage" className="space-y-8">
          <UsageTab />
        </TabsContent>

        <TabsContent value="plans" className="space-y-8">
          {subscription && hasActiveSubscription && !subscription.cancelAtPeriodEnd && subscription.plan.name !== "free" && (subscription.stripeSubscriptionId || subscription.razorpaySubscriptionId || subscription.paypalSubscriptionId || subscription.paystackSubscriptionCode || subscription.mercadopagoSubscriptionId) && (
            <div className="rounded-xl border border-border bg-card p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="h-10 w-10 rounded-xl bg-soft-blue text-primary flex items-center justify-center">
                  <Calendar className="h-5 w-5" />
                </div>
                <h3 className="text-lg font-semibold text-foreground">{t("billing.subscriptionPeriod") || "Subscription Period"}</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-lg p-4 border border-border bg-muted/40">
                  <div className="flex items-center gap-2 mb-1">
                    <Clock className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm font-medium text-muted-foreground">{t("billing.startDate") || "Start Date"}</span>
                  </div>
                  <div className="text-xl font-bold text-foreground" data-testid="text-subscription-start-date">
                    {subscription.currentPeriodStart ? format(new Date(subscription.currentPeriodStart), "MMM dd, yyyy") : "-"}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    {subscription.currentPeriodStart ? formatDistanceToNow(new Date(subscription.currentPeriodStart), { addSuffix: true }) : ""}
                  </div>
                </div>
                <div className="rounded-lg p-4 border border-border bg-muted/40">
                  <div className="flex items-center gap-2 mb-1">
                    <Calendar className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm font-medium text-muted-foreground">{t("billing.renewalDate") || "Renewal Date"}</span>
                  </div>
                  <div className="text-xl font-bold text-foreground" data-testid="text-subscription-end-date">
                    {subscription.currentPeriodEnd ? format(new Date(subscription.currentPeriodEnd), "MMM dd, yyyy") : "-"}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    {subscription.currentPeriodEnd ? formatDistanceToNow(new Date(subscription.currentPeriodEnd), { addSuffix: true }) : ""}
                  </div>
                </div>
              </div>
            </div>
          )}

          {subscription && subscription.cancelAtPeriodEnd && (subscription.stripeSubscriptionId || subscription.razorpaySubscriptionId || subscription.paypalSubscriptionId || subscription.paystackSubscriptionCode || subscription.mercadopagoSubscriptionId) && (
            <div className="rounded-xl border border-warning/30 bg-warning/10 p-6" data-testid="banner-subscription-cancelling">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 shrink-0 rounded-xl bg-warning/20 text-warning flex items-center justify-center">
                    <AlertCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">{t("billing.subscriptionCancelling")}</h3>
                    <p className="text-sm text-muted-foreground" data-testid="text-subscription-cancels-on">
                      {subscription.currentPeriodEnd
                        ? t("billing.cancelsOn", { date: format(new Date(subscription.currentPeriodEnd), "MMM dd, yyyy") })
                        : t("billing.subscriptionCancelling")}
                    </p>
                  </div>
                </div>
                {subscription.stripeSubscriptionId ? (
                  <Button
                    variant="outline"
                    onClick={() => reactivateMutation.mutate()}
                    disabled={reactivateMutation.isPending}
                    className="shrink-0 gap-2"
                    data-testid="button-reactivate-subscription"
                  >
                    {reactivateMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    {t("billing.reactivate")}
                  </Button>
                ) : (
                  // Self-service reactivation is only wired up for Stripe subscriptions today
                  // (no /api/{gateway}/reactivate-subscription route exists for Razorpay/PayPal/
                  // Paystack/MercadoPago) — point those users to support instead of hiding the
                  // fact that they have no way to undo the cancellation themselves.
                  <p className="shrink-0 text-sm text-muted-foreground" data-testid="text-reactivate-contact-support">
                    {t("billing.reactivateContactSupport")}
                  </p>
                )}
              </div>
            </div>
          )}

          {subscription && subscription.plan.name !== "free" && !subscription.cancelAtPeriodEnd && (subscription.stripeSubscriptionId || subscription.razorpaySubscriptionId || subscription.paypalSubscriptionId || subscription.paystackSubscriptionCode || subscription.mercadopagoSubscriptionId) && (
            <div className="flex justify-end">
              <Button
                variant="outline"
                onClick={() => setCancelDialogOpen(true)}
                data-testid="button-cancel-subscription"
              >
                {t("billing.cancelSubscription")}
              </Button>
            </div>
          )}

          <UpgradePlansContent />
        </TabsContent>

        <TabsContent value="packs" className="space-y-8">
          <div className="rounded-xl border border-border bg-card p-6 md:p-8">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6 mb-6">
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-xl bg-soft-blue text-primary flex items-center justify-center">
                  <Coins className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-foreground">{t("billing.creditsAndUsage")}</h2>
                  <p className="text-muted-foreground text-sm">{t("billing.creditsSubtitle")}</p>
                </div>
              </div>

              {buildAvailableCurrencies().length > 1 && (
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-muted-foreground" />
                  <Select value={selectedCurrency} onValueChange={setSelectedCurrency}>
                    <SelectTrigger className="w-[140px]" aria-label="Select currency" data-testid="select-billing-currency">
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
              )}
            </div>

            {!hasActiveSubscription && (
              <Alert className="mb-6 border-warning/20 bg-warning/10">
                <AlertCircle className="h-4 w-4 text-warning" />
                <AlertDescription className="text-warning">
                  {t("billing.membershipRequired")}
                </AlertDescription>
              </Alert>
            )}

            <div className="rounded-xl p-6 border border-border bg-muted/40 mb-8">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
                <div className="flex items-center gap-6">
                  <div className="h-16 w-16 rounded-2xl bg-card border border-border flex items-center justify-center">
                    <Wallet className="h-8 w-8 text-primary" />
                  </div>
                  <div>
                    <div className="text-sm font-medium text-muted-foreground mb-1">{t("billing.currentBalance")}</div>
                    <div className="text-4xl font-bold font-mono tabular-nums text-foreground" data-testid="text-credit-balance">
                      {currentBalance.toLocaleString()}
                    </div>
                    <div className="text-sm text-muted-foreground mt-1 flex items-center gap-1">
                      <Sparkles className="h-3 w-3" />
                      {t("billing.availableCredits")}
                    </div>
                  </div>
                </div>
                <Button
                  size="lg"
                  onClick={() => document.getElementById("credit-packages")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  disabled={!hasActiveSubscription || !packages || packages.length === 0}
                  data-testid="button-recharge-credits"
                >
                  <Plus className="h-5 w-5 mr-2" />
                  {t("billing.purchaseCredits")}
                </Button>
              </div>
            </div>

            {packages && packages.length > 0 && (
              <div className="space-y-4" id="credit-packages">
                <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                  <TrendingUp className="h-5 w-5 text-primary" />
                  {t("billing.creditPackages")}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {packages.map((pkg, index) => {
                      const priceInfo = getPackagePrice(pkg, selectedCurrency);
                      const displayPrice = parseFloat(priceInfo.price);
                      const currencySymbol = priceInfo.symbol;
                      const isPopular = index === 1;
                      
                      return (
                        <div
                          key={pkg.id}
                          className={`relative bg-card rounded-xl border transition-all duration-200 hover:shadow-sm ${
                            isPopular
                              ? "ring-1 ring-primary/40 border-primary/30"
                              : "border-border hover:border-primary/40"
                          }`}
                          data-testid={`card-package-${pkg.name.toLowerCase().replace(/\s+/g, "-")}`}
                        >
                          {isPopular && (
                            <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                              <Badge className="bg-primary text-primary-foreground shadow-sm gap-1">
                                <Sparkles className="h-3 w-3" />
                                {t("billing.popular")}
                              </Badge>
                            </div>
                          )}
                          <div className="p-5">
                            <div className="flex items-start justify-between mb-4">
                              <div>
                                <h4 className="text-lg font-semibold text-foreground">{pkg.name}</h4>
                                {pkg.description && (
                                  <p className="text-xs text-muted-foreground mt-0.5">{pkg.description}</p>
                                )}
                              </div>
                              <div className={`h-10 w-10 rounded-xl flex items-center justify-center ${
                                isPopular ? "bg-soft-blue text-primary" : "bg-muted text-muted-foreground"
                              }`}>
                                <Coins className="h-5 w-5" />
                              </div>
                            </div>

                            <div className="mb-4">
                              <div className="text-3xl font-bold text-foreground">
                                {currencySymbol}{displayPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </div>
                              <div className="flex items-center gap-2 mt-2">
                                <span className="text-xl font-mono font-semibold text-success">
                                  {pkg.credits.toLocaleString()}
                                </span>
                                <span className="text-sm text-muted-foreground">{t("billing.credits")}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 mb-4 text-xs text-muted-foreground">
                              <Check className="h-3.5 w-3.5 text-success" />
                              {currencySymbol}{(pkg.credits > 0 ? displayPrice / pkg.credits : 0).toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 })} {t("billing.perMinute")}
                            </div>

                            <Button
                              className="w-full"
                              variant={isPopular ? "default" : "outline"}
                              onClick={() => handlePurchaseCredits(pkg.id)}
                              disabled={!hasActiveSubscription || !!loadingCheckout}
                              data-testid={`button-buy-${pkg.name.toLowerCase().replace(/\s+/g, "-")}`}
                            >
                              {loadingCheckout === `package-${pkg.id}` ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <>
                                  {t("billing.purchase")}
                                  <ArrowUpRight className="h-4 w-4 ml-1" />
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
          </div>
        </TabsContent>

        <TabsContent value="history" className="space-y-8">
          <div className="rounded-xl border border-border bg-card p-6 md:p-8">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-xl bg-soft-blue text-primary flex items-center justify-center">
                  <Receipt className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-foreground">{t("billing.transactionHistory")}</h2>
                  <p className="text-muted-foreground text-sm">{t("billing.transactionSubtitle") || "View your credit transactions and payment history"}</p>
                </div>
              </div>
              <Button
                variant="outline"
                onClick={handleExportTransactions}
                data-testid="button-export-transactions"
              >
                <Download className="h-4 w-4 mr-2" />
                {t("billing.exportCSV")}
              </Button>
            </div>

            {transactions && transactions.length > 0 ? (
              <>
                <div className="rounded-xl border border-border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="font-semibold uppercase text-xs text-muted-foreground tracking-wider">{t("billing.tableHeaders.type")}</TableHead>
                        <TableHead className="font-semibold uppercase text-xs text-muted-foreground tracking-wider">{t("billing.tableHeaders.description")}</TableHead>
                        <TableHead className="font-semibold uppercase text-xs text-muted-foreground tracking-wider text-right">{t("billing.tableHeaders.amount")}</TableHead>
                        <TableHead className="font-semibold uppercase text-xs text-muted-foreground tracking-wider">{t("billing.tableHeaders.date")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...transactions]
                        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                        .slice(transactionPage * transactionPageSize, (transactionPage + 1) * transactionPageSize)
                        .map((transaction) => (
                        <TableRow key={transaction.id}>
                          <TableCell className="py-4">
                            <Badge
                              variant="secondary"
                              className={
                                transaction.type === "credit"
                                  ? "bg-success/10 text-success hover:bg-success/10 border border-success/20"
                                  : "bg-destructive/10 text-destructive hover:bg-destructive/10 border border-destructive/20"
                              }
                            >
                              {transaction.type === "credit" ? (
                                <><Plus className="h-3 w-3 mr-1" />{t("billing.credit")}</>
                              ) : (
                                <>{t("billing.debit")}</>
                              )}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-4">
                            <div className="font-medium text-sm text-foreground">{transaction.description}</div>
                            {transaction.stripePaymentId && (
                              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                                <CreditCard className="h-3 w-3" />
                                {transaction.stripePaymentId.substring(0, 20)}...
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="py-4 text-right">
                            <span className={`font-mono text-sm font-bold ${
                              transaction.type === "credit"
                                ? "text-success"
                                : "text-destructive"
                            }`}>
                              {transaction.type === "credit" ? "+" : "-"}{Math.abs(transaction.amount).toLocaleString()}
                            </span>
                          </TableCell>
                          <TableCell className="py-4">
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Clock className="h-3.5 w-3.5" />
                              {formatDistanceToNow(new Date(transaction.createdAt), { addSuffix: true })}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {totalTransactionPages > 1 && (
                  <div className="flex items-center justify-between mt-4">
                    <div className="text-sm text-muted-foreground">
                      {t("billing.pagination", {
                        start: transactionPage * transactionPageSize + 1,
                        end: Math.min((transactionPage + 1) * transactionPageSize, transactions.length),
                        total: transactions.length
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setTransactionPage(p => Math.max(0, p - 1))}
                        disabled={transactionPage === 0}
                        data-testid="button-billing-previous-page"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        {t("billing.previous")}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setTransactionPage(p => Math.min(p + 1, totalTransactionPages - 1))}
                        disabled={transactionPage >= totalTransactionPages - 1}
                        data-testid="button-billing-next-page"
                      >
                        {t("billing.next")}
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <EmptyState
                icon={Receipt}
                title={t("billing.noTransactions")}
              />
            )}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent data-testid="dialog-cancel-subscription">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-destructive" />
              {t("billing.cancelConfirmTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("billing.cancelConfirmMessage")}
            </DialogDescription>
          </DialogHeader>

          {subscription && (
            <div className="rounded-lg border border-border bg-muted/40 p-4 space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Plan</span>
                <span className="font-medium text-foreground">{subscription.plan.displayName}</span>
              </div>
              {subscription.currentPeriodEnd && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Access remains until</span>
                  <span className="font-medium text-foreground" data-testid="text-cancel-effective-date">
                    {format(new Date(subscription.currentPeriodEnd), "MMM dd, yyyy")}
                  </span>
                </div>
              )}
              <p className="text-xs text-muted-foreground pt-2 border-t border-border">
                You'll keep full access to your current plan and any remaining credits until the date above.
                Your subscription won't renew after that, and no further charges will be made.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelDialogOpen(false)}>
              {t("billing.keepSubscription")}
            </Button>
            <Button 
              variant="destructive" 
              onClick={() => cancelMutation.mutate()}
              disabled={cancelMutation.isPending}
              data-testid="button-confirm-cancel"
            >
              {cancelMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t("billing.cancelSubscription")
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {selectedPackageId && (
        <CreditPurchaseDialog
          open={purchaseDialogOpen}
          onOpenChange={handlePurchaseDialogOpenChange}
          packageId={selectedPackageId}
          onSuccess={handlePurchaseSuccess}
          currency={selectedCurrency}
        />
      )}
    </div>
  );
}
