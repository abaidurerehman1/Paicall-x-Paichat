/**
 * Form Submission ElevenLabs Tool Configuration
 * 
 * Configures the submit_form webhook tool for ElevenLabs agents.
 * When a Flow Agent needs to submit form data during a call, ElevenLabs calls
 * our webhook with the collected responses, which saves it to the database.
 * 
 * Tool Type: "webhook" (server-side) - ElevenLabs calls our endpoint directly
 * Security: Uses a shared secret token in header for webhook authentication
 */

import { getDomain } from "../utils/domain";
import crypto from "crypto";

let formWebhookSecret: string | null = null;

export function getFormWebhookSecret(): string {
  if (!formWebhookSecret) {
    formWebhookSecret = process.env.FORM_WEBHOOK_SECRET || crypto.randomBytes(32).toString("hex");
    if (!process.env.FORM_WEBHOOK_SECRET) {
      console.log(`📋 [Form Tool] Generated new webhook secret (set FORM_WEBHOOK_SECRET env var for persistence)`);
    }
  }
  return formWebhookSecret;
}

export function validateFormWebhookToken(providedToken: string | undefined): boolean {
  if (!providedToken) {
    return false;
  }
  const secret = getFormWebhookSecret();
  
  const providedBuffer = Buffer.from(providedToken);
  const secretBuffer = Buffer.from(secret);
  
  if (providedBuffer.length !== secretBuffer.length) {
    return false;
  }
  
  return crypto.timingSafeEqual(providedBuffer, secretBuffer);
}

export interface FormWebhookToolConfig {
  type: "webhook";
  name: string;
  description: string;
  api_schema: {
    url: string;
    method: "GET" | "POST";
    headers?: Record<string, string>;
    request_body_schema?: Record<string, any>;
  };
}

export interface FormFieldDefinition {
  id: string;
  question: string;
  fieldType: string;
  options?: string[] | null;
  isRequired: boolean;
  order: number;
}

/**
 * Sanitize field ID for ElevenLabs API compatibility
 * ElevenLabs only allows: alphanumeric, underscores, non-consecutive dots, and @ symbols
 * Replace hyphens and other invalid characters with underscores
 */
export function sanitizeFieldId(fieldId: string): string {
  return fieldId
    .replace(/-/g, "_")  // Replace hyphens with underscores
    .replace(/[^a-zA-Z0-9_.@]/g, "_")  // Replace other invalid chars
    .replace(/\.{2,}/g, ".")  // Collapse consecutive dots
    .replace(/_{2,}/g, "_");  // Collapse consecutive underscores
}

/**
 * Generate request body schema properties from form fields
 * Each field becomes a property in the request body
 */
function generateFieldProperties(fields: FormFieldDefinition[]): Record<string, any> {
  const properties: Record<string, any> = {
    contactName: {
      type: "string",
      description: "The name of the person filling the form"
    },
    contactPhone: {
      type: "string", 
      description: "The phone number exactly as spoken by the caller. Accept any format - with or without country code, spaces, dashes, or parentheses. Do NOT ask the caller to repeat or reformat their number."
    }
  };
  
  for (const field of fields) {
    const fieldKey = `field_${sanitizeFieldId(field.id)}`;
    
    switch (field.fieldType) {
      case "text":
        properties[fieldKey] = {
          type: "string",
          description: `Answer to: "${field.question}"`
        };
        break;
        
      case "number":
        properties[fieldKey] = {
          type: "number",
          description: `Numeric answer to: "${field.question}"`
        };
        break;
        
      case "yes_no":
        properties[fieldKey] = {
          type: "boolean",
          description: `Yes/No answer to: "${field.question}" (true = yes, false = no)`
        };
        break;
        
      case "multiple_choice":
        properties[fieldKey] = {
          type: "string",
          description: `Choice for: "${field.question}"${field.options?.length ? `. Options: ${field.options.join(", ")}` : ""}`
        };
        break;
        
      case "email":
        properties[fieldKey] = {
          type: "string",
          description: `Email address for: "${field.question}"`
        };
        break;
        
      case "phone":
        properties[fieldKey] = {
          type: "string",
          description: `Phone number for: "${field.question}". Accept any format.`
        };
        break;
        
      case "date":
        properties[fieldKey] = {
          type: "string",
          description: `Date for: "${field.question}". Can be natural language like 'tomorrow' or formatted date.`
        };
        break;
        
      case "rating":
        properties[fieldKey] = {
          type: "number",
          description: `Rating (1-5 or 1-10) for: "${field.question}"`
        };
        break;
        
      default:
        properties[fieldKey] = {
          type: "string",
          description: `Answer to: "${field.question}"`
        };
    }
  }
  
  return properties;
}

/**
 * Get required fields array from form fields
 */
function getRequiredFields(fields: FormFieldDefinition[]): string[] {
  const required = ["contactName", "contactPhone"];
  
  for (const field of fields) {
    if (field.isRequired) {
      required.push(`field_${sanitizeFieldId(field.id)}`);
    }
  }
  
  return required;
}

/**
 * Get the submit_form webhook tool configuration for ElevenLabs
 * @param formId - The database form ID
 * @param formName - The form name for the tool description
 * @param fields - The form fields to collect
 * @param agentId - The ElevenLabs agent ID
 */
export function getSubmitFormWebhookTool(
  formId: string,
  formName: string,
  fields: FormFieldDefinition[],
  agentId: string
): FormWebhookToolConfig {
  const domain = getDomain();
  const secret = getFormWebhookSecret();
  
  const webhookUrl = `${domain}/api/webhooks/elevenlabs/form/${secret}/${formId}/${agentId}`;
  
  const formIdSuffix = formId.slice(-8);
  const toolName = `submit_form_${formIdSuffix}`;
  
  console.log(`📋 [Form Tool] Creating webhook tool config for form ${formId}`);
  console.log(`   Tool name: ${toolName}`);
  console.log(`   Form: ${formName} (${fields.length} fields)`);
  console.log(`   Webhook URL: ${webhookUrl.replace(secret, "[TOKEN]")}`);
  
  const fieldDescriptions = fields
    .sort((a, b) => a.order - b.order)
    .map((f, i) => `${i + 1}. "${f.question}" (${f.fieldType}${f.isRequired ? ", required" : ""})`)
    .join("\n");
  
  return {
    type: "webhook",
    name: toolName,
    description: `Submit the "${formName}" form. Collect the following information from the caller before using this tool:\n${fieldDescriptions}\n\nOnce all required fields are collected, call this tool to save the form submission.`,
    api_schema: {
      url: webhookUrl,
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      request_body_schema: {
        type: "object",
        properties: generateFieldProperties(fields),
        required: getRequiredFields(fields)
      }
    }
  };
}

/** How the last step of a call flow closes the call (it does not wait for the move to the End node). */
export const CLOSE_CALL_STEPS = "thank the caller, say goodbye and end the call with the end_call tool";

/** Said after the answers were saved; the flow moves on once the step has said it. */
export const FORM_SAVED_PHRASE = "Your information has been saved successfully.";
/** Said after the answers were confirmed on a step without a form to save them to. */
export const FORM_NOTED_PHRASE = "Thank you, I have noted your details.";

export interface FormPromptOptions {
  /** The step has the submit_form tool (a form is attached), so answers can really be saved. */
  canSubmit: boolean;
  /** The step leads straight to the End: it closes the call itself once done. */
  closesCall: boolean;
}

/**
 * The instructions for a form step of a call flow. The opening is said once, only missing details are
 * asked for, other questions get a short answer before collecting continues (so the step never loops back
 * to its opening), and the step only says the answers were saved when it could save them.
 * `introMessage` must already be safe to put inside double quotes.
 */
export function generateFormCollectionPrompt(
  introMessage: string,
  formName: string,
  fields: FormFieldDefinition[],
  options: FormPromptOptions = { canSubmit: true, closesCall: false },
): string {
  const sortedFields = [...fields].sort((a, b) => a.order - b.order);
  
  const fieldInstructions = sortedFields.map((field, index) => {
    let instruction = `${index + 1}. Ask: "${field.question}"`;
    
    switch (field.fieldType) {
      case "yes_no":
        instruction += ` (Accept yes/no, yeah/nah, affirmative/negative responses)`;
        break;
      case "multiple_choice":
        if (field.options?.length) {
          instruction += ` (Options: ${field.options.join(", ")})`;
        }
        break;
      case "number":
        instruction += ` (Collect a number)`;
        break;
      case "email":
        instruction += ` (Collect email address, confirm spelling)`;
        break;
      case "phone":
        instruction += ` (Accept any phone format)`;
        break;
      case "rating":
        instruction += ` (Collect a rating, typically 1-5 or 1-10)`;
        break;
      case "date":
        instruction += ` (Accept natural language dates like "tomorrow", "next week")`;
        break;
    }
    
    if (field.isRequired) {
      instruction += ` [REQUIRED]`;
    }
    
    return instruction;
  }).join("\n");

  const details = fields.length
    ? `DETAILS TO COLLECT, in this order:\n${fieldInstructions}`
    : "DETAILS TO COLLECT: the details asked for in the opening.";

  const saving = options.canSubmit
    ? [
        "SAVING:",
        "- When every required detail is collected, call the submit_form tool once with all the answers.",
        `- When it succeeds, say: "${FORM_SAVED_PHRASE}"`,
        "- If it fails, apologise and try once more. If it fails again, tell the caller the team will follow up.",
      ]
    : [
        "CONFIRMING (nothing is saved on this step):",
        "- When every detail is collected, read the details back briefly so the caller can correct them.",
        `- Then say: "${FORM_NOTED_PHRASE}" Never say the details were saved.`,
      ];

  const finishing = options.closesCall
    ? `FINISHING: this is the last step. After that, ${CLOSE_CALL_STEPS}.`
    : "FINISHING: after that, move on to the next step.";

  return [
    `YOUR ROLE: collect the caller's details for "${formName}".`,
    "",
    "OPENING (say this ONCE, only when this step starts; never repeat it):",
    `"${introMessage}"`,
    "",
    details,
    "",
    "HOW TO COLLECT:",
    "- Ask only for details you do not have yet, one at a time. If the caller gives several at once, take them all. Never ask again for a detail already given.",
    "- If an answer is unclear, ask again for that one detail only.",
    "- If the caller asks something else, answer briefly if you can (use your knowledge base if you have one); otherwise say you cannot help with that on this call. Then continue with the next missing detail. Never start the questions again.",
    "",
    ...saving,
    "",
    finishing,
    "",
    "PHONE NUMBERS: when reading back a phone number, say each digit separately in small groups (\"nine, nine, nine, zero, one, five…\"), never as one large number.",
  ].join("\n");
}
