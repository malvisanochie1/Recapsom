import Inter_700Bold from './web-fonts/inter-bold';
import Inter_500Medium from './web-fonts/inter-medium';
import Inter_400Regular from './web-fonts/inter-regular';
import Inter_600SemiBold from './web-fonts/inter-semibold';

/**
 * The same letters for the website, cut down to Latin with every accent (Yoruba, Igbo, Hausa, Spanish and Portuguese
 * included) and common signs: about 60 KB each instead of 340. They travel inside the app's code, so a first visit asks
 * for four files fewer. Made from the @expo-google-fonts/inter files with pyftsubset, kept as WOFF2.
 */
export const FONT_FILES = { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold };
