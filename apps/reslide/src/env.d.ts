// CSS imports are handled by the bundler (see vite.config.ts).
declare module "*.css";
declare module "*.css?inline" {
  const css: string;
  export default css;
}
