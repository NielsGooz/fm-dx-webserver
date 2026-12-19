// The server sets a cookie at experimental/on, and from then on sends this device to the new pages. They have the way back.
$(function () {
    const go = () => { location.href = 'experimental/on'; };

    // The bar with plugin buttons is not there on a phone. The settings are.
    const $units = $('#imperial-units').closest('.form-group');
    const $switch = $units.clone().insertAfter($units);
    $switch.find('input').attr({ id: 'experimental-version', 'aria-label': 'Experimental version' }).on('change', go);
    $switch.find('label').attr('for', 'experimental-version');
    $switch.find('span').text('Experimental version');
    // Also after the Back button of the browser, which shows the page as it was left.
    $(window).on('pageshow', () => $('#experimental-version').prop('checked', false));

    // webserver.js loads these two functions after the page itself.
    const wait = setInterval(() => {
        if (typeof addIconToPluginPanel !== 'function' || typeof initTooltips !== 'function') return;
        clearInterval(wait);
        addIconToPluginPanel('experimental-button', 'Try new', 'solid', 'flask', 'Use the experimental version on this device');
        $('#experimental-button').on('click', go);
    }, 100);
});
