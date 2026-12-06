// Public privacy page (Google asks for one before an app that uses Google Calendar can be published).

export const metadata = { title: 'Privacy – Hermes CRM' };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-6 text-sm leading-relaxed">
      <h1 className="text-xl font-semibold">Privacy</h1>
      <p>Hermes CRM is a private tool used by one real estate broker to manage his own client conversations and follow-ups.</p>
      <h2 className="font-medium">Google Calendar</h2>
      <p>
        When you connect Google Calendar, Hermes CRM creates its own &quot;Hermes CRM&quot; calendar and adds, changes and removes
        follow-up events on that calendar only. It reads your other calendars so they can be shown alongside your follow-ups on the
        CRM&apos;s Calendar page. Calendar data is used only for this. It is not sold, shared with anyone, or used for advertising
        or to train AI models.
      </p>
      <p>
        The access token Google issues is stored encrypted. You can disconnect at any time from the Calendar page, which also revokes
        the access, or from your Google Account&apos;s security settings.
      </p>
      <p>Hermes CRM&apos;s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.</p>
      <h2 className="font-medium">Contact</h2>
      <p>imranmiahdxb@gmail.com</p>
    </main>
  );
}
