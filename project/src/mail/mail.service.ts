import { Injectable, Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Thin wrapper over nodemailer. Without SMTP_HOST it only logs the email (handy in development).
 * `send` THROWS when the provider fails - the queue worker relies on that to retry the job.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly from = process.env.MAIL_FROM ?? 'حكاية باسمك <no-reply@hekaya.local>';

  constructor() {
    const host = process.env.SMTP_HOST;
    if (host) {
      const port = Number(process.env.SMTP_PORT ?? 587);
      this.transporter = createTransport({
        host,
        port,
        secure: port === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
    } else {
      this.transporter = null;
    }
  }

  async send(msg: MailMessage): Promise<void> {
    if (!this.transporter) {
      this.logger.log(`[mail disabled] to=${msg.to} subject="${msg.subject}"\n${msg.text}`);
      return;
    }
    await this.transporter.sendMail({ from: this.from, ...msg });
  }
}
