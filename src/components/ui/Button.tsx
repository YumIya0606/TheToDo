import React from 'react';
import { cn } from '@/lib/utils';

// Button
interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg' | 'icon';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', ...props }, ref) => {
    // These primitives were the only emerald-green controls in a cyan-and-blue
    // interface, so a "Create First Entry" button read as a different product, and
    // white on emerald-600 measured 3.65:1 — under the 4.5:1 body-text minimum. The
    // ring follows the accent too, so focus is visible against the navy instead of
    // being a green halo that looks like a validation error.
    const base = "inline-flex items-center justify-center rounded-lg font-medium transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a192f] disabled:opacity-50 disabled:pointer-events-none";
    
    const variants = {
      primary: "bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold shadow-lg shadow-cyan-900/25",
      secondary: "bg-slate-800 hover:bg-slate-700 text-slate-100",
      outline: "border border-slate-700 hover:bg-slate-800 text-slate-300",
      ghost: "hover:bg-slate-800/50 text-slate-300 hover:text-slate-100",
      danger: "bg-red-900/50 hover:bg-red-800/50 text-red-200 border border-red-900/50",
    };

    const sizes = {
      sm: "h-8 px-3 text-xs",
      md: "h-10 px-4 text-sm",
      lg: "h-12 px-6 text-base",
      icon: "h-10 w-10 p-2",
    };

    return (
      <button ref={ref} className={cn(base, variants[variant], sizes[size], className)} {...props} />
    );
  }
);
Button.displayName = "Button";

// Input
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "flex h-10 w-full rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500/60 transition-all",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

// Card
export const Card = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("rounded-xl border border-slate-800 bg-slate-900/40 backdrop-blur-sm shadow-sm", className)}>
    {children}
  </div>
);

// Badge
export const Badge = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold border", className)}>
    {children}
  </span>
);