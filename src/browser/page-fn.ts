/**
 * A function for `evaluate` from its source text: page code needs no DOM types in this build,
 * and a bundler's `__name` wrapper never lands in the page.
 */
export const pageFn = <A, R>(src: string) =>
  new Function("el", "arg", `return (${src})(el, arg);`) as (el: unknown, arg: A) => R;
