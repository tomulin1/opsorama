/**
 * The page that `opsorama edit` serves on 127.0.0.1 (built into dist/app by scripts/build-scene-builder-app.mjs): the
 * scene builder connected to the local bridge with the token from the address.
 */
import '@opsorama/ui/styles.css';
import './styles.css';
import { mountSceneBuilder } from './mount';
import { bridgeToken } from './bridge-client';

const element = document.getElementById('root')!;
const token = bridgeToken();
if (token) mountSceneBuilder(element, { bridge: { token } });
else element.innerHTML = '<div class="sb-message"><h1>Opsorama scene builder</h1><p role="alert">This address has no session token. Open the full address that opsorama edit printed (it ends with #token=...).</p></div>';
