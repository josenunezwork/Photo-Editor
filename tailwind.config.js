/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)',
        inset: 'var(--bg-inset)',
        app: 'var(--bg-app)',
        panel: 'var(--bg-panel)',
        'panel-raised': 'var(--bg-panel-raised)',
        input: 'var(--bg-input)',
        hover: 'var(--bg-hover)',
        active: 'var(--bg-active)',
        border: 'var(--border)',
        strong: 'var(--border-strong)',
        control: 'var(--border-control)',
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        muted: 'var(--text-muted)',
        'on-canvas': 'var(--text-on-canvas)',
        'ruler-ink': 'var(--ruler-ink)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        'accent-muted': 'var(--accent-muted)',
        ask: 'var(--ask)',
        'ask-hover': 'var(--ask-hover)',
        'ask-muted': 'var(--ask-muted)',
        'ask-action': 'var(--ask-action)',
        'ask-action-hover': 'var(--ask-action-hover)',
        'on-ask-action': 'var(--on-ask-action)',
        action: 'var(--action)',
        'action-hover': 'var(--action-hover)',
        'action-border': 'var(--action-border)',
        danger: 'var(--danger)',
        'danger-action': 'var(--danger-action)',
        'danger-action-hover': 'var(--danger-action-hover)',
        'graph-guide': 'var(--graph-guide)',
        'graph-neutral': 'var(--graph-neutral)',
        'graph-red': 'var(--graph-red)',
        'graph-green': 'var(--graph-green)',
        'graph-blue': 'var(--graph-blue)',
        // Derived accent/danger washes. Every colour in this map is a bare
        // `var()`, which Tailwind 3 cannot apply an opacity modifier to —
        // `bg-danger/10` compiles to nothing at all. These named surfaces are
        // what that idiom has to become; `scripts/check-ui-contract.ts` derives
        // its ban list from this map so the dead form cannot come back.
        'accent-surface': 'var(--accent-surface)',
        'accent-surface-strong': 'var(--accent-surface-strong)',
        'accent-veil': 'var(--accent-veil)',
        'danger-surface': 'var(--danger-surface)',
        'danger-surface-strong': 'var(--danger-surface-strong)',
        // Semantic state pair; see the measured contrast table in
        // src/theme/tokens.css. `-surface` is the card wash, `-border` its
        // frame, and the bare token the icon / dot / left-border hue.
        success: 'var(--success)',
        'success-surface': 'var(--success-surface)',
        'success-border': 'var(--success-border)',
        warn: 'var(--warn)',
        'warn-surface': 'var(--warn-surface)',
        'warn-border': 'var(--warn-border)',
      },
      borderRadius: {
        DEFAULT: 'var(--radius)',
        md: 'var(--radius)',
        panel: 'var(--radius-panel)',
        floating: 'var(--radius-floating)',
      },
      spacing: {
        toolbar: 'var(--toolbar-w)',
        panel: 'var(--panel-w)',
        topbar: 'var(--topbar-h)',
        optionsbar: 'var(--optionsbar-h)',
        statusbar: 'var(--statusbar-h)',
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'SF Pro Text', 'Inter', 'system-ui', 'sans-serif'],
      },
      transitionTimingFunction: {
        pro: 'cubic-bezier(0.2, 0, 0, 1)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'fade-out': {
          from: { opacity: '1' },
          to: { opacity: '0' },
        },
        'dialog-in': {
          from: { opacity: '0', transform: 'translate(-50%, -50%) scale(0.96)' },
          to: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' },
        },
        'dialog-out': {
          from: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' },
          to: { opacity: '0', transform: 'translate(-50%, -50%) scale(0.98)' },
        },
        'palette-in': {
          from: { opacity: '0', transform: 'translateX(-50%) scale(0.97)' },
          to: { opacity: '1', transform: 'translateX(-50%) scale(1)' },
        },
        'palette-out': {
          from: { opacity: '1', transform: 'translateX(-50%) scale(1)' },
          to: { opacity: '0', transform: 'translateX(-50%) scale(0.985)' },
        },
        'pop-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'pop-out': {
          from: { opacity: '1', transform: 'scale(1)' },
          to: { opacity: '0', transform: 'scale(0.96)' },
        },
        'slide-up-fade': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 140ms cubic-bezier(0.2, 0, 0, 1)',
        'fade-out': 'fade-out 110ms cubic-bezier(0.2, 0, 0, 1)',
        'dialog-in': 'dialog-in 150ms cubic-bezier(0.2, 0, 0, 1)',
        'dialog-out': 'dialog-out 110ms cubic-bezier(0.2, 0, 0, 1)',
        'palette-in': 'palette-in 150ms cubic-bezier(0.2, 0, 0, 1)',
        'palette-out': 'palette-out 110ms cubic-bezier(0.2, 0, 0, 1)',
        'pop-in': 'pop-in 130ms cubic-bezier(0.2, 0, 0, 1)',
        'pop-out': 'pop-out 100ms cubic-bezier(0.2, 0, 0, 1)',
        'slide-up-fade': 'slide-up-fade 220ms cubic-bezier(0.2, 0, 0, 1) both',
      },
    },
  },
  plugins: [],
};
