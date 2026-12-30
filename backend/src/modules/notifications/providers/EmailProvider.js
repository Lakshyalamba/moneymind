import NotificationProvider from './NotificationProvider.js';

export class EmailProvider extends NotificationProvider {
  constructor() {
    super('email');
  }

  async send() {
    // Placeholder for a future mail provider.
    console.log(JSON.stringify({ event: 'notification_email_simulated' }));
    return true;
  }
}

export default EmailProvider;
