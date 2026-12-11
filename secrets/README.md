# secrets/

Put the WeChat "mini program code upload key" (小程序代码上传密钥) here as `private.key`,
or pass another path with `--key`. Everything in this folder except this README is ignored by git.

Only `mp:preview` / `mp:upload` (miniprogram-ci) need the key. The DevTools CLI path
(`mp:preview:devtools` / `mp:upload:devtools`) uses the logged-in DevTools session instead.
