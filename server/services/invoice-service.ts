"use strict";

/**
 * Re-export invoice service from the centralized payment engine.
 * This ensures a single source of truth for invoice generation.
 */
export { 
  InvoiceService, 
  invoiceService, 
  generateInvoiceForTransaction,
  type LineItem,
  type CompanyInfo
} from "../engines/payment/invoice-service";
