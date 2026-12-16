import ashtrathLint from '@ashtrath/oxc-config/lint'

export default ashtrathLint({
  type: 'app',
  antislop: {
    slop: false,
    sonarjs: true,
  },
  typescript: {
    typeAware: true,
  },
})
