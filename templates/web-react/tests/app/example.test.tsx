import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../src/App';

// Example tests, written with React Testing Library: render a component, find what a person sees by
// its role and name, act on it the way a person would, then check what changed. Replace them with
// tests for your real components and pages.
describe('App', () => {
  it('shows its heading', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Hello world!' })).toBeTruthy();
  });
});

/** Stands in for an interactive component of your own. */
function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      Clicked {count} times
    </button>
  );
}

describe('an interactive component', () => {
  it('updates after a click', async () => {
    const user = userEvent.setup();
    render(<Counter />);
    await user.click(screen.getByRole('button', { name: 'Clicked 0 times' }));
    expect(screen.getByRole('button', { name: 'Clicked 1 times' })).toBeTruthy();
  });
});
