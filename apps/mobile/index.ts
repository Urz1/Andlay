import { patchTextForTranslation } from './src/i18n/patchText';
patchTextForTranslation();
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
