import type {Config} from 'tailwindcss';
import colors from 'tailwindcss/colors';
import tailwindcssAnimate from 'tailwindcss-animate';
import typographyPlugin from '@tailwindcss/typography';

export default {
  darkMode: ['class'],
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        body: ['"Source Sans 3"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        headline: ['"Source Sans 3"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        // Money uses the text face with tabular figures, set in globals.css.
        code: ['"Source Sans 3"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        document: ['"Source Serif 4"', 'Georgia', 'serif'],
      },
      colors: {
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        rule: 'hsl(var(--rule))',
        positive: 'hsl(var(--positive))',
        warning: 'hsl(var(--warning))',
        // Older screens name palette shades for gains and warnings. Pointing the
        // text shades at the tokens keeps them readable in light and dark.
        emerald: { ...colors.emerald, 600: 'hsl(var(--positive) / <alpha-value>)', 700: 'hsl(var(--positive) / <alpha-value>)' },
        amber: { ...colors.amber, 600: 'hsl(var(--warning) / <alpha-value>)', 700: 'hsl(var(--warning) / <alpha-value>)' },
        brand: {
          emerald: '#285943',
          navy: '#293A5E',
          mint: '#F0FAF5',
          charcoal: '#1A1F24',
          tint: '#CFE5DA',
        },
        chart: {
          '1': 'hsl(var(--chart-1))',
          '2': 'hsl(var(--chart-2))',
          '3': 'hsl(var(--chart-3))',
          '4': 'hsl(var(--chart-4))',
          '5': 'hsl(var(--chart-5))',
        },
        sidebar: {
          DEFAULT: 'hsl(var(--sidebar-background))',
          foreground: 'hsl(var(--sidebar-foreground))',
          primary: 'hsl(var(--sidebar-primary))',
          'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
          accent: 'hsl(var(--sidebar-accent))',
          'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
          border: 'hsl(var(--sidebar-border))',
          ring: 'hsl(var(--sidebar-ring))',
        },
      },
      borderRadius: {
        '2xl': 'calc(var(--radius) + 2px)',
        xl: 'calc(var(--radius) + 2px)',
        lg: 'var(--radius)',
        md: 'var(--radius)',
        sm: '2px',
      },
      // Only things that float above the page cast a shadow.
      boxShadow: {
        sm: 'none',
        DEFAULT: 'none',
        md: '0 4px 14px rgb(0 0 0 / 0.14)',
        lg: '0 10px 32px rgb(0 0 0 / 0.18)',
        xl: '0 10px 32px rgb(0 0 0 / 0.18)',
        '2xl': '0 10px 32px rgb(0 0 0 / 0.18)',
      },
      keyframes: {
        'accordion-down': {
          from: {
            height: '0',
          },
          to: {
            height: 'var(--radix-accordion-content-height)',
          },
        },
        'accordion-up': {
          from: {
            height: 'var(--radix-accordion-content-height)',
          },
          to: {
            height: '0',
          },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
      typography: ({ theme }: { theme: any }) => ({
        DEFAULT: {
          css: {
            h2: {
              fontFamily: theme('fontFamily.headline'),
            },
          },
        },
      }),
    },
  },
  plugins: [tailwindcssAnimate, typographyPlugin],
} satisfies Config;
