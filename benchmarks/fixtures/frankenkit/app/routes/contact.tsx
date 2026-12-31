import { Form, useActionData, type ActionArgs } from '@frankenkit/router';

interface ContactResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly submittedName?: string;
}

export async function action({ request }: ActionArgs) {
  const form = await request.formData();
  const name = String(form.get('name') ?? '').trim();
  const message = String(form.get('message') ?? '').trim();

  if (!name || !message) {
    return Response.json(
      { ok: false, error: 'Name and message are required.' } satisfies ContactResult,
      { status: 422 },
    );
  }

  return { ok: true, submittedName: name };
}

export default function ContactPage() {
  const result = useActionData<ContactResult>();
  return (
    <section>
      <h1>Contact</h1>
      <Form method="post">
        <div>
          <label htmlFor="name">Name</label>
          <input id="name" name="name" type="text" />
        </div>
        <div>
          <label htmlFor="message">Message</label>
          <textarea id="message" name="message" />
        </div>
        <button type="submit">Send</button>
      </Form>
      {result?.error ? <p role="alert">{result.error}</p> : null}
      {result?.ok ? <p>Submitted by {result.submittedName}</p> : null}
    </section>
  );
}
