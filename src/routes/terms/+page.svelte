<script lang="ts">
	import { resolve } from '$app/paths';
</script>

<main class="wrap page" style="max-width:740px">
	<h1>Terms of use</h1>
	<h2 class="mt-8">Voluntary use</h2>
	<p class="mt-2 leading-7">
		Every test is optional. Start a test only if you accept these terms and have permission to test
		the device. You choose the workload, settings and how long to let it run. You can stop a test at
		any time while the browser responds.
	</p>
	<h2 class="mt-8">Risks and your responsibilities</h2>
	<p class="mt-2 leading-7">
		Testing can increase heat and power draw, exhaust memory, crash the browser or system, corrupt
		or erase data, or damage hardware. Even a short test can cause problems. You are responsible for
		checking the device’s limits, cooling and power supply, backing up important data, choosing
		appropriate settings and supervising the run. Review
		<a class="inline-link" href={resolve('/safety')}>testing safety</a> before you start. Do not run a
		test if you cannot accept these risks.
	</p>
	<h2 class="mt-8">Using results</h2>
	<p class="mt-2 leading-7">
		Measurements and calculations can be inaccurate or incomplete. A passing result cannot certify
		hardware health or safe temperatures. A failed test alone cannot diagnose a fault. Read the <a
			class="inline-link"
			href={resolve('/methods')}
		>
			methods
		</a> and verify results independently before making decisions about repairs, purchases or system settings.
	</p>
	<h2 class="mt-8">Warranties and liability</h2>
	<p class="mt-2 leading-7">
		Use Vigilum at your own risk. To the fullest extent permitted by law, the site and software are
		provided “as is” and “as available”, without express or implied warranties, including accuracy,
		safety, availability, merchantability or fitness for a particular purpose.
	</p>
	<p class="mt-2 leading-7">
		To the fullest extent permitted by law, Vigilum’s operator, authors and contributors exclude
		liability for losses arising from using or being unable to use Vigilum or relying on its
		results. This includes hardware damage, lost or corrupted data, downtime, lost income and
		indirect or consequential losses. These terms do not limit rights or exclude liability where the
		law does not allow it.
	</p>
	<h2 class="mt-8">Ownership</h2>
	<p class="mt-2 leading-7">
		You may inspect, build and run Vigilum locally for evaluation, research, testing or preparing
		contributions. Redistribution, public hosting and rebranding of the application require prior
		written permission, subject to rights you already hold.
	</p>
	<p class="mt-2 leading-7">
		You may use the Vigilum name, unmodified logo and screenshots to describe the project in
		reviews, tutorials and documentation. See the
		<a href="/notices.txt" rel="external" class="inline-link">branding and third-party notices</a>
		for details.
	</p>
</main>
