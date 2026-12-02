import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { buildResetToken } from '../common/utils/crypto.util';
import { MailService } from '../mail/mail.service';
import { renderEmail } from '../mail/templates';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Worker: consumes the "email" queue. Jobs carry IDs only; the data is loaded here so every email
 * reflects fresh information. Any thrown error makes BullMQ retry the job (exponential back-off,
 * see NotificationsService). A fixed jobId per notification prevents duplicate jobs.
 */
@Processor('email', { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);
  private readonly frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173';

  constructor(
    private prisma: PrismaService,
    private mail: MailService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case 'notification':
        return this.sendNotification(job.data.notificationId);
      case 'password-reset':
        return this.sendPasswordReset(job.data.tokenId);
      case 'gift-card':
        return this.sendGiftCard(job.data.giftCardId);
      case 'password-changed':
        return this.sendPasswordChanged(job.data.userId);
      default:
        this.logger.warn(`Unknown email job "${job.name}"`);
    }
  }

  private async sendNotification(notificationId: number) {
    const n = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      select: { id: true, title: true, body: true, user: { select: { email: true, name: true } } },
    });
    if (!n) return; // deleted meanwhile

    const { html, text } = renderEmail({
      title: n.title,
      paragraphs: [`مرحباً ${n.user.name}،`, ...(n.body ? [n.body] : [])],
      cta: { label: 'فتح حكاية باسمك', url: this.frontendUrl },
    });
    await this.mail.send({ to: n.user.email, subject: n.title, html, text }); // throws -> retry
    this.logger.log(`Email sent to ${n.user.email}: "${n.title}" (notification ${n.id})`);
  }

  private async sendPasswordReset(tokenId: string) {
    const t = await this.prisma.passwordReset.findUnique({
      where: { id: tokenId },
      select: { id: true, usedAt: true, expiresAt: true, user: { select: { email: true, name: true } } },
    });
    if (!t || t.usedAt || t.expiresAt < new Date()) return; // used / expired / superseded: nothing to send

    const url = `${this.frontendUrl}/reset-password?token=${encodeURIComponent(buildResetToken(t.id))}`;
    const minutes = process.env.RESET_TOKEN_TTL_MINUTES ?? '30';
    const { html, text } = renderEmail({
      title: 'إعادة تعيين كلمة المرور',
      paragraphs: [
        `مرحباً ${t.user.name}،`,
        `وصلنا طلب لإعادة تعيين كلمة المرور لحسابك. اضغط على الزر أدناه لاختيار كلمة مرور جديدة. الرابط صالح لمدة ${minutes} دقيقة ويُستخدم مرة واحدة فقط.`,
      ],
      cta: { label: 'اختيار كلمة مرور جديدة', url },
      footer: 'إذا لم تطلب ذلك فتجاهل هذه الرسالة، ولن يتغير شيء في حسابك.',
    });
    await this.mail.send({ to: t.user.email, subject: 'إعادة تعيين كلمة المرور - حكاية باسمك', html, text });
    this.logger.log(`Password reset email sent to ${t.user.email}`);
  }

  /** The gift code e-mail (Arabic + English in one message: we do not know the recipient's language). */
  private async sendGiftCard(giftCardId: number) {
    const g = await this.prisma.giftCard.findUnique({
      where: { id: giftCardId },
      select: {
        code: true, recipientName: true, recipientEmail: true, message: true, status: true, expiresAt: true,
        purchaser: { select: { name: true } },
        plan: { select: { name: true, kind: true } },
      },
    });
    // nothing to send: no address, already redeemed / cancelled / expired
    if (!g || !g.recipientEmail || g.status !== 'active' || g.expiresAt < new Date()) return;

    const until = g.expiresAt.toISOString().slice(0, 10);
    const { html, text } = renderEmail({
      title: `🎁 ${g.purchaser.name} أهداك قصة باسمك · sent you a gift`,
      paragraphs: [
        `مرحباً ${g.recipientName}،`,
        `${g.purchaser.name} أهداك: ${g.plan.name}. هديتك قصة صوتية يكون فيها الطفل هو البطل، باسمه وصديقه وحيوانه الأليف.`,
        ...(g.message ? [`رسالة من ${g.purchaser.name}: ${g.message}`] : []),
        `لاستخدام الهدية: سجّل الدخول وأدخل الكود التالي في صفحة «استبدال هدية». صالح حتى ${until}.`,
        `Hello ${g.recipientName}, ${g.purchaser.name} sent you a gift: ${g.plan.name}. Enter the code below on the "Redeem a gift" page. Valid until ${until}.`,
      ],
      highlight: g.code,
      cta: { label: 'استبدال الهدية · Redeem', url: `${this.frontendUrl}/redeem?code=${encodeURIComponent(g.code)}` },
      footer: 'إذا وصلتك هذه الرسالة بالخطأ فتجاهلها. If you received this by mistake, just ignore it.',
    });
    await this.mail.send({ to: g.recipientEmail, subject: `هدية لك من ${g.purchaser.name} 🎁 - حكاية باسمك`, html, text });
    this.logger.log(`Gift card ${giftCardId} e-mailed to ${g.recipientEmail}`);
  }

  private async sendPasswordChanged(userId: number) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
    if (!user) return;
    const { html, text } = renderEmail({
      title: 'تم تغيير كلمة المرور',
      paragraphs: [
        `مرحباً ${user.name}،`,
        'تم تغيير كلمة مرور حسابك وتسجيل خروجك من جميع الأجهزة. إذا لم تكن أنت من قام بذلك فتواصل معنا فوراً.',
      ],
    });
    await this.mail.send({ to: user.email, subject: 'تم تغيير كلمة المرور - حكاية باسمك', html, text });
  }
}
