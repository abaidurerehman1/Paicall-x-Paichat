/**
 * WhatsWay (third-party WhatsApp provider) — not connected yet.
 *
 * Core checks whatswayService.getSettings(userId)?.isActive before falling back to it, so
 * returning null keeps every caller on Meta. To add WhatsWay, implement getSettings,
 * getTemplates and sendTemplate with the same shapes as meta-whatsapp.service.ts once the
 * provider's API documentation and an API key are available.
 */
export class WhatsWayService {
  readonly available = false;

  async getSettings(_userId: string): Promise<{ isActive: boolean } | null> {
    return null;
  }

  async getTemplates(_userId: string): Promise<Array<{ name: string; language?: string; components?: any[] }>> {
    return [];
  }

  async getTemplateByName(_userId: string, _name: string) {
    return null;
  }

  async sendTemplate(
    _userId: string,
    _to: string,
    _templateName: string,
    _language?: string,
    _components?: any[],
    _meta?: { callId?: string; agentId?: string },
  ): Promise<{ messageId: string; status: string }> {
    throw new Error("WhatsWay is not connected. Use Meta WhatsApp in Settings → Messaging.");
  }
}

export const whatswayService = new WhatsWayService();
