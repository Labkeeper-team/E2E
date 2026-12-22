import { test } from '../../fixtures';
import {
    input,
    landingTestsEnabled,
    requireUserCredentials,
} from '../../input';

// Each guest run spends the shared daily anonymous limit, so the scenario stops after a few of them
const GUEST_RUNS = 3;
// Other LaTeX templates include project files, which a guest compilation cannot read
const GUEST_COMPILABLE_CATEGORY = 'diploma';
const LOGIN_REQUIRED_PROBLEM =
    'Builds without signing in are used up for today';

test.describe('New user LaTeX preview scenarios', () => {
    // The landing comes from production alone, so a stand serving the editor bundle on / never reaches it
    test.skip(
        () => !landingTestsEnabled,
        'Landing scenarios need ENABLE_LANDING_TESTS'
    );

    test('compiles a LaTeX template as a guest, logs in and compiles its clone @authenticated @scenario', async ({
        app,
    }) => {
        test.setTimeout(10 * 60_000);
        // The login form of the modal asks for a captcha exactly like registration does
        test.skip(
            !input.captchaBypassToken,
            'Logging in from the example needs E2E_CAPTCHA_BYPASS_TOKEN'
        );

        const user = requireUserCredentials();
        let exampleId = '';
        let guestCompilations = 0;
        let guestLimitReached = false;
        let cloneName = '';

        await test.step('opens a LaTeX template from the landing catalog', async () => {
            await app.landing.open();
            await app.landing.declineCookies();
            // The editor takes the site language, and its steps below read English labels
            await app.landing.chooseLanguage('en');
            await app.landing.openTemplates();
            exampleId = await app.landing.chooseTemplate(
                GUEST_COMPILABLE_CATEGORY,
                'latex'
            );
            await app.landing.clickTemplate(exampleId);
            await app.navigation.openEditor(`/project/${exampleId}`);
            await app.editor.expectReadOnlyPublicProject();
        });

        // access.spec spends the same per-address limit in every profile, so the guest runs wait for the profile Playwright starts last
        const profileNames = test
            .info()
            .config.projects.map((project) => project.name);
        // A name taken from the run survives a rename of the profile and keeps the step alive in a single-profile config
        const guestProfile = profileNames.at(-1);
        const runsAsGuest = test.info().project.name === guestProfile;

        await test.step('compiles the template as a guest several times', async () => {
            if (!runsAsGuest) {
                test.info().annotations.push({
                    type: 'guest compilations',
                    description: `checked only in ${guestProfile} to keep the anonymous limit`,
                });
                return;
            }
            while (guestCompilations < GUEST_RUNS) {
                const result = await app.compilation.runPdfAsGuest();
                if (result.outcome === 'loginRequired') {
                    guestLimitReached = true;
                    break;
                }
                await app.results.expectPdfFrom(result.pdfUri);
                guestCompilations += 1;
            }

            test.info().annotations.push({
                type: 'guest compilations',
                description: guestLimitReached
                    ? `${guestCompilations} compiled before the anonymous limit`
                    : `${guestCompilations} compiled, the anonymous limit was not reached`,
            });
        });

        await test.step('asks the guest to log in after the run limit', async () => {
            if (!guestLimitReached) {
                test.info().annotations.push({
                    type: 'anonymous limit',
                    description:
                        'not reached, the login prompt after runs was not checked',
                });
                return;
            }
            await app.auth.expectLoginRequired();
            // The modal overlay covers the problems header, so the panel opens only after the modal is gone
            await app.auth.closeAuthModal();
            await app.results.expectCompilationError(LOGIN_REQUIRED_PROBLEM);
        });

        // A template without files opens as the guest's own copy without a login (LabkeeperEditor#338)
        let loginModalOpen = false;
        await test.step('offers the guest a copy of the template', async () => {
            const offer = await app.editor.guestCopyOffer();
            test.info().annotations.push({
                type: 'guest copy',
                description:
                    offer === 'edit_copy'
                        ? 'edited a copy without a login'
                        : 'the template has files, cloning asked for a login',
            });
            if (offer === 'clone') {
                await app.editor.requestCloneAsGuest();
                await app.auth.expectLoginRequired();
                loginModalOpen = true;
                return;
            }
            await app.editor.openGuestCopy();
        });

        await test.step('logs in with the test account', async () => {
            if (loginModalOpen) {
                await app.auth.loginInOpenAuthModal(user);
            } else {
                await app.auth.login(user);
            }
            const privacyPolicyShown =
                await app.auth.acceptPrivacyPolicyIfShown();
            test.info().annotations.push({
                type: 'privacy policy',
                description: privacyPolicyShown
                    ? 'a new version was accepted in the modal after the login'
                    : 'the test account had accepted it before the run',
            });
        });

        await test.step('returns to the template and clones it', async () => {
            await app.navigation.openEditor(`/project/${exampleId}`);
            await app.editor.expectReadOnlyPublicProject();
            await app.projects.cloneOpenedProject(user);
            await app.editor.expectOwnEditableProject();
            // The clone keeps the template title, which matches several rows in the list of a permanent account
            cloneName = app.projects.uniqueProjectName('preview-clone');
            await app.editor.renameProjectWithEnter(cloneName);
        });

        await test.step('compiles the cloned project', async () => {
            const pdfUri = await app.compilation.runPdfSuccessfully();
            await app.results.expectPdfFrom(pdfUri);
        });

        await test.step('finds the clone in My projects', async () => {
            await app.projects.openListFromProject();
            await app.projects.expectProjectInCurrentList(cloneName);
        });
    });
});
