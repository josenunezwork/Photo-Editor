/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    // Without the `inset` color, `ring-inset` is only Tailwind's inner-ring utility. With it, the same class also
    // painted the ring in --bg-inset, over the color the element asked for.
    ringColor: ({ theme }) => {
      const { inset: _inset, ...colors } = theme('colors');
      return { DEFAULT: 'var(--accent)', ...colors };
    },
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)',
        inset: 'var(--bg-inset)',
        app: 'var(--bg-app)',
        panel: 'var(--bg-panel)',
        'panel-raised': 'var(--bg-panel-raised)',
        input: 'var(--bg-input)',
        elevated: 'var(--bg-elevated)',
        'dialog-footer': 'var(--bg-dialog-footer)',
        hairline: 'var(--hairline)',
        scrim: 'var(--scrim)',
        // Spec name `control-fill`; the CSS variable is --field-fill because --control-fill is the older opaque fill.
        'control-fill': 'var(--field-fill)',
        'control-fill-hover': 'var(--control-fill-hover)',
        'control-track': 'var(--control-track)',
        'slider-track': 'var(--slider-track)',
        'button-fill': 'var(--button-fill)',
        'button-fill-hover': 'var(--button-fill-hover)',
        hover: 'var(--bg-hover)',
        active: 'var(--bg-active)',
        border: 'var(--border)',
        strong: 'var(--border-strong)',
        control: 'var(--border-control)',
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        muted: 'var(--text-muted)',
        'on-canvas': 'var(--text-on-canvas)',
        'on-canvas-strong': 'var(--text-on-canvas-strong)',
        'ruler-ink': 'var(--ruler-ink)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        'accent-muted': 'var(--accent-muted)',
        'on-accent': 'var(--on-accent)',
        ask: 'var(--ask)',
        'ask-hover': 'var(--ask-hover)',
        'ask-muted': 'var(--ask-muted)',
        'ask-action': 'var(--ask-action)',
        'ask-action-hover': 'var(--ask-action-hover)',
        'on-ask-action': 'var(--on-ask-action)',
        action: 'var(--action)',
        'action-hover': 'var(--action-hover)',
        'action-border': 'var(--action-border)',
        'on-action': 'var(--on-action)',
        'canvas-ink': 'var(--canvas-ink)',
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
        'accent-surface-hover': 'var(--accent-surface-hover)',
        'accent-surface-strong': 'var(--accent-surface-strong)',
        'accent-surface-strong-hover': 'var(--accent-surface-strong-hover)',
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
        // AI states (src/theme/tokens.css): one name per meaning, so Ask's surfaces say the same thing the same way.
        'ai-working': 'var(--ai-working)',
        'ai-ready': 'var(--ai-ready)',
        'ai-advisory': 'var(--ai-advisory)',
        'ai-advisory-surface': 'var(--ai-advisory-surface)',
        'ai-error': 'var(--ai-error)',
        'ai-error-raised': 'var(--ai-error-raised)',
      },
      opacity: { dim: 'var(--dim-opacity)' },
      // Without `inset`: a ring color of that name turns `ring-inset` into a color too, and it painted over the real one
      // (every refused field drew a black or white edge instead of the danger hue).
      ringColor: { inset: undefined },
      borderRadius: {
        DEFAULT: 'var(--radius)',
        md: 'var(--radius)',
        lg: 'var(--radius)',
        sm: 'var(--radius-mark)',
        inner: 'var(--radius-inner)',
        panel: 'var(--radius-panel)',
        floating: 'var(--radius-floating)',
        dialog: 'var(--radius-dialog)',
      },
      boxShadow: {
        // Three levels (docs/DESIGN_SYSTEM.md, Surfaces and chrome). Tailwind's size names land on them too, so a class
        // written from habit cannot add a fourth depth; a `shadow-black/*` beside one has no effect.
        raised: 'var(--elevation-raised)',
        floating: 'var(--elevation-floating)',
        dialog: 'var(--shadow-dialog)',
        sm: 'var(--elevation-raised)',
        md: 'var(--elevation-raised)',
        DEFAULT: 'var(--elevation-raised)',
        lg: 'var(--elevation-floating)',
        xl: 'var(--elevation-floating)',
        '2xl': 'var(--shadow-dialog)',
        thumb: 'var(--thumb-shadow)',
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
        // One curve in, one out: a bare `transition-*` (Tailwind's DEFAULT) and `ease-out` / `ease-in` are the tokens too.
        DEFAULT: 'var(--ease-out)',
        out: 'var(--ease-out)',
        in: 'var(--ease-in)',
        pro: 'var(--ease-out)',
        ai: 'var(--ease-ai)',
        'ai-settle': 'var(--ease-ai-settle)',
      },
      transitionDuration: {
        // duration-150 is the hover token, and so is a `transition-*` that names no duration
        DEFAULT: 'var(--motion-fast)',
        150: 'var(--motion-fast)',
        'ai-enter': 'var(--motion-ai-enter)',
        'ai-reveal': 'var(--motion-ai-reveal)',
        'ai-region': 'var(--motion-ai-region)',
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
          from: { opacity: '0', transform: 'translate(-50%, -50%) scale(var(--motion-scale))' },
          to: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' },
        },
        'dialog-out': {
          from: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' },
          to: { opacity: '0', transform: 'translate(-50%, -50%) scale(var(--motion-scale))' },
        },
        'palette-in': {
          from: { opacity: '0', transform: 'translateX(-50%) scale(var(--motion-scale))' },
          to: { opacity: '1', transform: 'translateX(-50%) scale(1)' },
        },
        'palette-out': {
          from: { opacity: '1', transform: 'translateX(-50%) scale(1)' },
          to: { opacity: '0', transform: 'translateX(-50%) scale(var(--motion-scale))' },
        },
        'pop-in': {
          from: { opacity: '0', transform: 'scale(var(--motion-scale))' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'pop-out': {
          from: { opacity: '1', transform: 'scale(1)' },
          to: { opacity: '0', transform: 'scale(var(--motion-scale))' },
        },
        'slide-up-fade': {
          from: { opacity: '0', transform: 'translateY(var(--motion-distance))' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      // App-wide layers (docs/DESIGN_SYSTEM.md, Layers). A class later in the alphabet wins when both sit on one element,
      // which is how a dialog's `z-over-…` or `z-safety` class outranks its own `z-dialog`.
      zIndex: {
        page: 'var(--z-page)',
        cover: 'var(--z-cover)',
        notice: 'var(--z-notice)',
        dialog: 'var(--z-dialog)',
        'over-dialog': 'var(--z-over-dialog)',
        'over-studio': 'var(--z-over-studio)',
        safety: 'var(--z-safety)',
        'safety-confirm': 'var(--z-safety-confirm)',
      },
      animation: {
        'fade-in': 'fade-in var(--motion-fast) var(--ease-out)',
        'fade-out': 'fade-out var(--motion-fast) var(--ease-in)',
        'dialog-in': 'dialog-in var(--motion-base) var(--ease-out)',
        'dialog-out': 'dialog-out var(--motion-fast) var(--ease-in)',
        'palette-in': 'palette-in var(--motion-base) var(--ease-out)',
        'palette-out': 'palette-out var(--motion-fast) var(--ease-in)',
        'pop-in': 'pop-in var(--motion-fast) var(--ease-out)',
        'pop-out': 'pop-out var(--motion-fast) var(--ease-in)',
        // `backwards`, not `both`: a held opacity keeps the element a backdrop root, so glass inside it stops blurring.
        'slide-up-fade': 'slide-up-fade var(--motion-slow) var(--ease-out) backwards',
        // The tick on finished work, drawn left to right once. index.css owns the keyframes; a checkbox draws the same way.
        done: 'check-draw var(--motion-slow) var(--ease-out)',
      },
    },
  },
  corePlugins: {
    fontSize: false,
    lineHeight: false,
  },
  plugins: [
    ({ matchUtilities, theme }) => {
      const pxToRem = (value) => {
        if (typeof value !== 'string') return value;
        const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
        return match ? `${Number(match[1]) / 16}rem` : value;
      };
      matchUtilities(
        {
          text: (value, { modifier }) => {
            const [fontSize, options] = Array.isArray(value) ? value : [value, undefined];
            const opts = typeof options === 'string' ? { lineHeight: options } : (options ?? {});
            const lineHeight = modifier ?? opts.lineHeight;
            return {
              'font-size': pxToRem(fontSize),
              ...(lineHeight === undefined ? {} : { 'line-height': pxToRem(lineHeight) }),
              ...(opts.letterSpacing === undefined ? {} : { 'letter-spacing': opts.letterSpacing }),
              ...(opts.fontWeight === undefined ? {} : { 'font-weight': opts.fontWeight }),
            };
          },
        },
        {
          values: theme('fontSize'),
          modifiers: theme('lineHeight'),
          type: ['absolute-size', 'relative-size', 'length', 'percentage'],
        },
      );
      matchUtilities(
        {
          leading: (value) => ({ 'line-height': pxToRem(value) }),
        },
        {
          values: theme('lineHeight'),
        },
      );
    },
  ],
};
