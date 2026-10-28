import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { CreditCard, FileText, Download, Receipt, Loader2, ChevronLeft, ChevronRight, ArrowLeft } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";

interface Transaction {
  id: string;
  type: string;
  gateway: string;
  amount: string;
  currency: string;
  description: string;
  status: string;
  planName: string | null;
  packageName: string | null;
  hasInvoice: boolean;
  invoiceId: string | null;
  invoiceNumber: string | null;
  hasRefund: boolean;
  refundId: string | null;
  refundNoteNumber: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface TransactionHistoryResponse {
  transactions: Transaction[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}

interface TransactionHistoryProps {
  embedded?: boolean;
}

export default function TransactionHistory({ embedded = false }: TransactionHistoryProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [page, setPage] = useState(0);
  const [downloadingInvoice, setDownloadingInvoice] = useState<string | null>(null);
  const [downloadingRefundNote, setDownloadingRefundNote] = useState<string | null>(null);
  const limit = 10;
  
  const { data, isLoading, isError } = useQuery<TransactionHistoryResponse>({
    queryKey: ["/api/transactions/history", { limit, offset: page * limit }],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }
      
      const response = await fetch(`/api/transactions/history?limit=${limit}&offset=${page * limit}`, {
        headers,
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error("Failed to fetch transactions");
      }
      return response.json();
    },
  });

  const handleDownloadInvoice = async (invoiceId: string, invoiceNumber?: string) => {
    setDownloadingInvoice(invoiceId);
    try {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }
      
      const response = await fetch(`/api/invoices/${invoiceId}/download`, {
        headers,
        credentials: "include",
      });
      
      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: "Failed to download invoice" }));
        throw new Error(error.message || "Failed to download invoice");
      }
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Invoice-${invoiceNumber || invoiceId}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      
      toast({
        title: t("transactionHistory.invoiceDownloaded"),
        description: t("transactionHistory.invoiceDownloadedDesc"),
      });
    } catch (error: any) {
      toast({
        title: t("transactionHistory.downloadFailed"),
        description: error.message || "Failed to download invoice",
        variant: "destructive",
      });
    } finally {
      setDownloadingInvoice(null);
    }
  };

  const handleDownloadRefundNote = async (refundId: string, refundNoteNumber?: string) => {
    setDownloadingRefundNote(refundId);
    try {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }
      
      const response = await fetch(`/api/refunds/${refundId}/download`, {
        headers,
        credentials: "include",
      });
      
      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: "Failed to download refund note" }));
        throw new Error(error.message || "Failed to download refund note");
      }
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `RefundNote-${refundNoteNumber || refundId}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      
      toast({
        title: t("transactionHistory.refundNoteDownloaded"),
        description: t("transactionHistory.refundNoteDownloadedDesc"),
      });
    } catch (error: any) {
      toast({
        title: t("transactionHistory.downloadFailed"),
        description: error.message || "Failed to download refund note",
        variant: "destructive",
      });
    } finally {
      setDownloadingRefundNote(null);
    }
  };

  const formatCurrency = (amount: string, currency: string) => {
    const currencySymbols: Record<string, string> = {
      "USD": "$", "EUR": "€", "GBP": "£", "INR": "₹", "BRL": "R$",
      "NGN": "₦", "GHS": "₵", "ZAR": "R", "MXN": "$", "ARS": "$",
    };
    const symbol = currencySymbols[currency] || `${currency  } `;
    return `${symbol}${parseFloat(amount).toFixed(2)}`;
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge variant="secondary" className="bg-success/10 text-success">{t("transactionHistory.statusCompleted")}</Badge>;
      case "pending":
        return <Badge variant="secondary" className="bg-warning/10 text-warning">{t("transactionHistory.statusPending")}</Badge>;
      case "failed":
        return <Badge variant="secondary" className="bg-destructive/10 text-destructive">{t("transactionHistory.statusFailed")}</Badge>;
      case "refunded":
        return <Badge variant="secondary" className="bg-muted text-muted-foreground">{t("transactionHistory.statusRefunded")}</Badge>;
      default:
        return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const getTypeBadge = (type: string, planName: string | null, packageName: string | null) => {
    if (type === "subscription") {
      return (
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="bg-soft-blue text-primary">
            {t("transactionHistory.typeSubscription")}
          </Badge>
          {planName && <span className="text-sm text-muted-foreground">{planName}</span>}
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2">
        <Badge variant="secondary" className="bg-success/10 text-success">
          {t("transactionHistory.typeCredits")}
        </Badge>
        {packageName && <span className="text-sm text-muted-foreground">{packageName}</span>}
      </div>
    );
  };

  const getGatewayLabel = (gateway: string) => {
    const labels: Record<string, string> = {
      "stripe": "Stripe",
      "razorpay": "Razorpay",
      "paypal": "PayPal",
      "paystack": "Paystack",
      "mercadopago": "MercadoPago",
    };
    return labels[gateway] || gateway;
  };

  const totalPages = data ? Math.ceil(data.pagination.total / limit) : 0;

  if (isLoading) {
    return (
      <LoadingState />
    );
  }

  if (isError) {
    return (
      <EmptyState
        icon={CreditCard}
        title={t("transactionHistory.errorTitle")}
        description={t("transactionHistory.errorDescription")}
      />
    );
  }

  const transactions = data?.transactions || [];

  return (
    <div className="space-y-8">
      <PageHeader
        title={t("transactionHistory.title")}
        description={t("transactionHistory.subtitle")}
        icon={Receipt}
        actions={
          !embedded && (
            <Link href="/app/billing">
              <Button variant="outline" data-testid="button-back-to-billing">
                <ArrowLeft className="h-4 w-4 mr-2" />
                {t("transactionHistory.backToBilling")}
              </Button>
            </Link>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <StatCard
          label={t("transactionHistory.totalTransactions")}
          value={data?.pagination.total || 0}
          icon={Receipt}
          accent="slate"
          valueTestId="text-total-transactions"
        />
        <StatCard
          label={t("transactionHistory.invoicesAvailable")}
          value={transactions.filter(tx => tx.hasInvoice).length}
          icon={FileText}
          accent="indigo"
          valueTestId="text-invoices-available"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-muted-foreground" />
            {t("transactionHistory.recentTransactions")}
          </CardTitle>
          <CardDescription>{t("transactionHistory.recentTransactionsDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          {transactions.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title={t("transactionHistory.emptyTitle")}
              description={t("transactionHistory.emptyDescription")}
              action={
                <Link href="/app/billing">
                  <Button data-testid="button-view-plans">
                    {t("transactionHistory.viewPlans")}
                  </Button>
                </Link>
              }
            />
          ) : (
            <>
              <div className="rounded-lg border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("transactionHistory.columnDate")}</TableHead>
                      <TableHead>{t("transactionHistory.columnType")}</TableHead>
                      <TableHead>{t("transactionHistory.columnDescription")}</TableHead>
                      <TableHead>{t("transactionHistory.columnAmount")}</TableHead>
                      <TableHead>{t("transactionHistory.columnGateway")}</TableHead>
                      <TableHead>{t("transactionHistory.columnStatus")}</TableHead>
                      <TableHead className="text-right">{t("transactionHistory.columnDocuments")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.map((tx) => (
                      <TableRow key={tx.id} data-testid={`row-transaction-${tx.id}`}>
                        <TableCell className="font-mono text-sm">
                          {format(new Date(tx.createdAt), "MMM d, yyyy")}
                          <div className="text-xs text-muted-foreground">
                            {format(new Date(tx.createdAt), "h:mm a")}
                          </div>
                        </TableCell>
                        <TableCell>{getTypeBadge(tx.type, tx.planName, tx.packageName)}</TableCell>
                        <TableCell className="max-w-xs truncate">{tx.description}</TableCell>
                        <TableCell className="font-mono font-medium">
                          {formatCurrency(tx.amount, tx.currency)}
                        </TableCell>
                        <TableCell>
                          <span className="text-sm text-muted-foreground">{getGatewayLabel(tx.gateway)}</span>
                        </TableCell>
                        <TableCell>{getStatusBadge(tx.status)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-col items-end gap-1">
                            {tx.hasInvoice && tx.invoiceId && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDownloadInvoice(tx.invoiceId!, tx.invoiceNumber || undefined)}
                                disabled={downloadingInvoice === tx.invoiceId}
                                data-testid={`button-download-invoice-${tx.id}`}
                              >
                                {downloadingInvoice === tx.invoiceId ? (
                                  <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                                ) : (
                                  <FileText className="h-4 w-4 mr-1" />
                                )}
                                {t("transactionHistory.downloadInvoice")}
                              </Button>
                            )}
                            {tx.hasRefund && tx.refundId && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDownloadRefundNote(tx.refundId!, tx.refundNoteNumber || undefined)}
                                disabled={downloadingRefundNote === tx.refundId}
                                data-testid={`button-download-refund-note-${tx.id}`}
                              >
                                {downloadingRefundNote === tx.refundId ? (
                                  <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                                ) : (
                                  <Download className="h-4 w-4 mr-1" />
                                )}
                                {t("transactionHistory.downloadRefundNote")}
                              </Button>
                            )}
                            {!tx.hasInvoice && !tx.hasRefund && (
                              <span className="text-sm text-muted-foreground">-</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              
              {totalPages > 1 && (
                <div className="flex items-center justify-between mt-4">
                  <div className="text-sm text-muted-foreground">
                    {t("transactionHistory.pagination", { 
                      start: page * limit + 1, 
                      end: Math.min((page + 1) * limit, data?.pagination.total || 0),
                      total: data?.pagination.total || 0 
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(p => Math.max(0, p - 1))}
                      disabled={page === 0}
                      data-testid="button-previous-page"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      {t("transactionHistory.previous")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(p => p + 1)}
                      disabled={!data?.pagination.hasMore}
                      data-testid="button-next-page"
                    >
                      {t("transactionHistory.next")}
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
