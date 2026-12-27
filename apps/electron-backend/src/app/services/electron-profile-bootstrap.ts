import { app } from 'electron';
import { getElectronUserDataPath } from '@iptvnator/shared/database';
import { activateSourceServerProfile } from './source-server-config';

activateSourceServerProfile();

const override = getElectronUserDataPath();
// No legacy lookup here: old IPTVnator profiles belong to another app.
if (override) app.setPath('userData', override);
