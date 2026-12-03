import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('soummamDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: process.env.npm_package_version || '0.1.0'
}));
