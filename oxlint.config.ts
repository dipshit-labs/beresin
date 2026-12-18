import ashtrathLint from '@ashtrath/oxc-config/lint'

export default ashtrathLint({
  type: 'app',
  nextjs: true,
  react: true,
  antislop: {
    slop: false,
    sonarjs: true,
  },
  typescript: {
    typeAware: true,
  },

  // TODO: Adjust the path if the file get moved.
  tailwindcss: {
    entryPoint: 'apps/web/src/app/globals.css',
  },
})
