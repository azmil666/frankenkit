import { clsx } from 'clsx';
import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import styles from './CompatPanel.module.css';

interface CompatFormValues {
  readonly name: string;
  readonly email: string;
}

export function CompatForm() {
  const [submitted, setSubmitted] = useState<CompatFormValues | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CompatFormValues>({
    defaultValues: { name: '', email: '' },
  });

  const onValid = (values: CompatFormValues) => {
    setSubmitted(values);
  };

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(onValid)(event);
      }}
      noValidate
    >
      <div>
        <label htmlFor="rhf-name">Name</label>
        <input
          id="rhf-name"
          data-testid="rhf-name"
          {...register('name', { required: 'Name is required' })}
        />
        {errors.name ? (
          <p role="alert" data-testid="rhf-name-error" className={styles.errorText}>
            {errors.name.message}
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor="rhf-email">Email</label>
        <input
          id="rhf-email"
          data-testid="rhf-email"
          {...register('email', {
            required: 'Email is required',
            pattern: {
              value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
              message: 'Valid email is required',
            },
          })}
        />
        {errors.email ? (
          <p role="alert" data-testid="rhf-email-error" className={styles.errorText}>
            {errors.email.message}
          </p>
        ) : null}
      </div>
      <button type="submit" data-testid="rhf-submit" className={clsx(styles.submitBtn)}>
        Submit RHF
      </button>
      {submitted ? (
        <p data-testid="rhf-result" className={styles.badge}>
          <CheckCircle2 size={16} aria-hidden="true" />
          Submitted: {submitted.name} ({submitted.email})
        </p>
      ) : null}
    </form>
  );
}
