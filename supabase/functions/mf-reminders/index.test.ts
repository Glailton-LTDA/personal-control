import webpush from 'npm:web-push@3.6.7';
let handler: (request: Request) => Promise<Response>;
const serve = Deno.serve;
Deno.serve = ((callback: unknown) => {
  handler = callback as typeof handler;
  return {};
}) as typeof Deno.serve;
await import('./index.ts');
Deno.serve = serve;
const equal = (actual: unknown, expected: unknown) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
};
for(const mode of ['revoked','both-disabled','transactions-disabled','invoices-disabled','week','today-only','error','cars-error','cars-cleanup-error']) Deno.test(
  `finance worker honors account settings and rechecks device consent: ${mode}`,
  async () => {
    Deno.env.set('CRON_SECRET', 'test-secret');
    Deno.env.set('SUPABASE_URL', 'https://push.test');
    Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-key');
    const keys = webpush.generateVAPIDKeys();
    Deno.env.set('VAPID_PUBLIC_KEY', keys.publicKey);
    Deno.env.set('VAPID_PRIVATE_KEY', keys.privateKey);
    Deno.env.set('MF_VAPID_MAILTO', 'mailto:test@example.com');
    const fetch = globalThis.fetch;
    const send = webpush.sendNotification;
    let sent = 0;const payloads:Record<string,unknown>[]=[];
    const requests: URL[] = [];
    webpush.sendNotification = async (_subscription:unknown,body:unknown) => {
      payloads.push(JSON.parse(String(body)));
      sent++;
      return {};
    };
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const due = new Date(`${today}T12:00:00Z`);if(mode==='week') due.setUTCDate(due.getUTCDate()+7);
    globalThis.fetch = ((input) => {
      const url = new URL(String(input));
      requests.push(url);
      let payload: unknown = [];
      if ((mode === 'cars-error' && url.pathname.endsWith('/car_claim_reminders')) ||
          (mode === 'cars-cleanup-error' && url.pathname.endsWith('/car_document_cleanup_candidates')))
        return Promise.resolve(Response.json({message:'private car error'},{status:400}));
      if(url.pathname.endsWith('/notification_settings')) {
        if(mode==='error') return Promise.resolve(Response.json({message:'private error'},{status:400}));
        payload={push_finance_transactions_enabled:!['both-disabled','transactions-disabled'].includes(mode),push_finance_invoices_enabled:!['both-disabled','invoices-disabled'].includes(mode),finance_reminder_days:mode==='week'?7:mode==='today-only'?0:3};
      }
      if(url.pathname.endsWith('/push_delivery_allowed')) payload=mode!=='revoked';
      if (
        url.pathname.endsWith('/push_subscriptions') &&
        url.searchParams.get('select') !== 'id'
      )
        payload = [
          {
            id: 'device',
            user_id: 'owner',
            endpoint: 'https://fcm.googleapis.com/test',
            p256dh: 'key',
            auth: 'auth',
            language: 'en',
          },
        ];
      if (url.pathname.endsWith('/mf_accounts'))
        payload = [
          {
            id: 'account',
            name: 'Example',
            currency: 'BRL',
            account_type: 'CONTA',
          },
        ];
      if (url.pathname.endsWith('/mf_transactions'))
        payload = [
          {
            id: 'tx',
            account_id: 'account',
            type: 'DESPESA',
            description: 'Example',
            amount: 10,
            status: 'PENDENTE',
            payment_date: due.toISOString().slice(0,10),
            due_date: due.toISOString().slice(0,10),
          },
        ];
      return Promise.resolve(Response.json(payload));
    }) as typeof globalThis.fetch;
    try {
      const response = await handler(
        new Request('https://worker.test', {
          method: 'POST',
          headers: { Authorization: 'Bearer test-secret' },
        }),
      );
      if(mode==='error'){equal(response.status,500);equal(sent,0);equal(requests.filter(url=>url.pathname.endsWith('/mf_accounts')).length,0);return;}
      equal(response.status, 200);
      const expected=['week','today-only','invoices-disabled','cars-error','cars-cleanup-error'].includes(mode)?1:0;
      equal(await response.json(), { success: true, sent: expected });
      equal(sent, expected);
      equal(requests.filter(url=>url.pathname.endsWith('/notification_settings')).length,1);
      if(mode==='both-disabled'){equal(requests.filter(url=>url.pathname.endsWith('/mf_accounts')).length,0);return;}
      if(mode==='transactions-disabled'){equal(requests.filter(url=>url.pathname.endsWith('/mf_transactions')).length,0);return;}
      if(mode==='week') equal(payloads[0].title,'Example is due in 7 days');
      if(mode==='today-only') equal(payloads[0].title,'Example is due today');
      equal(
        requests.filter((url) => url.pathname.endsWith('/push_subscriptions'))
          .length,
        1,
      );
      equal(requests.filter(url=>url.pathname.endsWith('/push_delivery_allowed')).length,1);
      for (const url of requests) {
        if (url.searchParams.get('select')?.includes('*'))
          throw new Error('wildcard projection');
        if (
          url.pathname.endsWith('/mf_accounts') ||
          url.pathname.endsWith('/mf_transactions')
        )
          equal(url.searchParams.get('user_id'), 'eq.owner');
      }
    } finally {
      globalThis.fetch = fetch;
      webpush.sendNotification = send;
    }
  },
);
