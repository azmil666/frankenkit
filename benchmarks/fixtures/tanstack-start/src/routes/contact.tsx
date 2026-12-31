import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { useState, type FormEvent } from 'react';

interface ContactResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly submittedName?: string;
}

const submitContact = createServerFn({ method: 'POST' })
  .inputValidator((input: { name: string; message: string }) => input)
  .handler(async ({ data }): Promise<ContactResult> => {
    const name = data.name.trim();
    const message = data.message.trim();
    if (!name || !message) {
      return { ok: false, error: 'Name and message are required.' };
    }
    return { ok: true, submittedName: name };
  });

export const Route = createFileRoute('/contact')({
  component: ContactPage,
});

function ContactPage() {
  const [result, setResult] = useState<ContactResult | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const res = await submitContact({
      data: {
        name: String(form.get('name') ?? ''),
        message: String(form.get('message') ?? ''),
      },
    });
    setResult(res);
  }

  return (
    <section>
      <h1>Contact</h1>
      <form
        method="post"
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
      >
        <div>
          <label htmlFor="name">Name</label>
          <input id="name" name="name" type="text" />
        </div>
        <div>
          <label htmlFor="message">Message</label>
          <textarea id="message" name="message" />
        </div>
        <button type="submit">Send</button>
      </form>
      {result?.error ? <p role="alert">{result.error}</p> : null}
      {result?.ok ? <p>Submitted by {result.submittedName}</p> : null}
    </section>
  );
}
