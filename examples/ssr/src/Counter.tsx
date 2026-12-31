import { useState, type ReactElement } from 'react';

export function Counter(): ReactElement {
  const [count, setCount] = useState(0);

  return (
    <button
      type="button"
      className="frankenkit-counter"
      onClick={() => {
        setCount((prev) => prev + 1);
      }}
    >
      Count: {count}
    </button>
  );
}
