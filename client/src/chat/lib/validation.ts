import { z } from "zod";

export const PASSWORD_HINT =
  "Use 8+ characters with upper and lower case, a number, and a symbol.";

const EMAIL_RE =
  /^[a-z0-9](?:[a-z0-9._%+-]{0,63}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z]{2,})+$/;

export const emailSchema = z
  .string()
  .trim()
  .min(1, "Email is required")
  .max(255, "Email is too long")
  .transform((value) => value.toLowerCase())
  .refine((value) => !value.includes("..") && EMAIL_RE.test(value), "Enter a valid email address");

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, "Enter your full name")
  .max(100, "Name is too long")
  .refine((value) => !/^\d+$/.test(value), "Name cannot be only numbers")
  .refine((value) => /\p{L}/u.test(value), "Name must include letters")
  .refine(
    (value) => /^[\p{L}\p{M}\d\s.'-]+$/u.test(value),
    "Name can only include letters, spaces, hyphens, and apostrophes",
  );

export const strongPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password is too long")
  .refine((value) => /[a-z]/.test(value), "Password must include a lowercase letter")
  .refine((value) => /[A-Z]/.test(value), "Password must include an uppercase letter")
  .refine((value) => /\d/.test(value), "Password must include a number")
  .refine((value) => /[^A-Za-z0-9]/.test(value), "Password must include a symbol");

export const signupSchema = z.object({
  fullName: fullNameSchema,
  email: emailSchema,
  password: strongPasswordSchema,
});

export const feedbackRatingSchema = z
  .string()
  .trim()
  .regex(/^[1-5]$/, "Rating must be a number from 1 to 5");

export const feedbackMessageSchema = z
  .string()
  .trim()
  .min(1, "Message is required")
  .max(2000, "Message is too long")
  .refine((value) => !/^\d+$/.test(value.replace(/\s+/g, "")), "Message cannot be only numbers")
  .refine((value) => /\p{L}/u.test(value), "Message must include letters");
